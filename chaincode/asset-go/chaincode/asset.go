// Package chaincode implementa o registro de ativos corporativos com suporte
// a bloqueio (lock) para espelhamento em uma rede Ethereum via Hyperledger Cacti.
package chaincode

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"regexp"

	"github.com/hyperledger/fabric-contract-api-go/v2/contractapi"
)

// Estados possíveis de um ativo.
const (
	StatusActive = "ACTIVE"
	StatusLocked = "LOCKED"
)

// Nomes dos eventos emitidos para o conector Fabric do Cacti.
const (
	EventAssetLocked   = "AssetLocked"
	EventAssetUnlocked = "AssetUnlocked"
)

// Atributo X.509 (emitido pela Fabric CA) que identifica o operador da ponte.
const (
	BridgeRoleAttr  = "tcc.role"
	BridgeRoleValue = "bridge"
)

var ethAddressRe = regexp.MustCompile(`^0x[0-9a-fA-F]{40}$`)

// Asset é o ativo digital corporativo registrado no livro-razão.
type Asset struct {
	ID           string `json:"id"`
	Description  string `json:"description"`
	Owner        string `json:"owner"`    // ID da identidade X.509 do dono (x509::subject::issuer)
	OwnerMSP     string `json:"ownerMSP"` // MSP da organização do dono
	Status       string `json:"status"`
	EthRecipient string `json:"ethRecipient"` // endereço Ethereum que recebe a representação enquanto LOCKED
	LockTxID     string `json:"lockTxId"`     // txId do bloqueio vigente; identifica a travessia (lockRef)
	DataHash     string `json:"dataHash"`     // SHA-256 dos dados imutáveis do ativo (vira o tokenURI no Ethereum)
}

// BridgeEvent é o payload dos eventos AssetLocked e AssetUnlocked, um registro
// auditável de cada travessia. O BLP não depende dele: detecta os bloqueios pelas
// invocações de LockAsset nos blocos e confirma o estado antes de agir.
type BridgeEvent struct {
	AssetID      string `json:"assetId"`
	Owner        string `json:"owner"`
	OwnerMSP     string `json:"ownerMSP"`
	EthRecipient string `json:"ethRecipient"`
	DataHash     string `json:"dataHash"`
	LockRef      string `json:"lockRef"` // txId do bloqueio ao qual o evento se refere
	TxID         string `json:"txId"`
}

// AssetContract expõe as transações do chaincode.
type AssetContract struct {
	contractapi.Contract
}

// CreateAsset registra um novo ativo cujo dono é a identidade que invoca a transação.
func (c *AssetContract) CreateAsset(ctx contractapi.TransactionContextInterface, id string, description string) (*Asset, error) {
	if id == "" {
		return nil, fmt.Errorf("id do ativo é obrigatório")
	}
	exists, err := c.AssetExists(ctx, id)
	if err != nil {
		return nil, err
	}
	if exists {
		return nil, fmt.Errorf("ativo %s já existe", id)
	}

	owner, ownerMSP, err := callerIdentity(ctx)
	if err != nil {
		return nil, err
	}

	asset := &Asset{
		ID:          id,
		Description: description,
		Owner:       owner,
		OwnerMSP:    ownerMSP,
		Status:      StatusActive,
	}
	asset.DataHash = dataHash(asset)

	return asset, putAsset(ctx, asset)
}

// ReadAsset retorna o ativo com o id informado.
func (c *AssetContract) ReadAsset(ctx contractapi.TransactionContextInterface, id string) (*Asset, error) {
	raw, err := ctx.GetStub().GetState(id)
	if err != nil {
		return nil, fmt.Errorf("falha ao ler o estado: %w", err)
	}
	if raw == nil {
		return nil, fmt.Errorf("ativo %s não existe", id)
	}
	var asset Asset
	if err := json.Unmarshal(raw, &asset); err != nil {
		return nil, err
	}
	return &asset, nil
}

// AssetExists informa se existe um ativo com o id informado.
func (c *AssetContract) AssetExists(ctx contractapi.TransactionContextInterface, id string) (bool, error) {
	raw, err := ctx.GetStub().GetState(id)
	if err != nil {
		return false, fmt.Errorf("falha ao ler o estado: %w", err)
	}
	return raw != nil, nil
}

// LockAsset bloqueia o ativo para que sua representação seja cunhada no Ethereum
// em favor de ethRecipient. Somente o dono do ativo pode bloqueá-lo.
func (c *AssetContract) LockAsset(ctx contractapi.TransactionContextInterface, id string, ethRecipient string) (*Asset, error) {
	if !ethAddressRe.MatchString(ethRecipient) {
		return nil, fmt.Errorf("endereço Ethereum inválido: %s", ethRecipient)
	}
	asset, err := c.ReadAsset(ctx, id)
	if err != nil {
		return nil, err
	}
	caller, _, err := callerIdentity(ctx)
	if err != nil {
		return nil, err
	}
	if caller != asset.Owner {
		return nil, fmt.Errorf("somente o dono pode bloquear o ativo %s", id)
	}
	if asset.Status != StatusActive {
		return nil, fmt.Errorf("ativo %s não está ACTIVE (status atual: %s)", id, asset.Status)
	}

	asset.Status = StatusLocked
	asset.EthRecipient = ethRecipient
	asset.LockTxID = ctx.GetStub().GetTxID()
	if err := putAsset(ctx, asset); err != nil {
		return nil, err
	}
	return asset, emit(ctx, EventAssetLocked, asset)
}

// UnlockAsset desbloqueia o ativo após a queima de sua representação no Ethereum.
// O ativo volta sempre ao dono original. Somente a identidade da ponte pode invocá-la,
// e lockRef deve ser o txId do bloqueio vigente, o que impede que um evento de
// devolução antigo (replay) desbloqueie uma travessia posterior.
func (c *AssetContract) UnlockAsset(ctx contractapi.TransactionContextInterface, id string, lockRef string) (*Asset, error) {
	if err := ctx.GetClientIdentity().AssertAttributeValue(BridgeRoleAttr, BridgeRoleValue); err != nil {
		return nil, fmt.Errorf("somente a identidade da ponte pode desbloquear ativos: %w", err)
	}
	asset, err := c.ReadAsset(ctx, id)
	if err != nil {
		return nil, err
	}
	if asset.Status != StatusLocked {
		return nil, fmt.Errorf("ativo %s não está LOCKED (status atual: %s)", id, asset.Status)
	}
	if asset.LockTxID != lockRef {
		return nil, fmt.Errorf("lockRef %s não corresponde ao bloqueio vigente do ativo %s", lockRef, id)
	}

	recipient := asset.EthRecipient
	asset.Status = StatusActive
	asset.EthRecipient = ""
	asset.LockTxID = ""
	if err := putAsset(ctx, asset); err != nil {
		return nil, err
	}
	// O evento carrega o endereço e o bloqueio encerrado, para fins de auditoria.
	evt := *asset
	evt.EthRecipient = recipient
	evt.LockTxID = lockRef
	return asset, emit(ctx, EventAssetUnlocked, &evt)
}

// GetAllAssets retorna todos os ativos do livro-razão.
func (c *AssetContract) GetAllAssets(ctx contractapi.TransactionContextInterface) ([]*Asset, error) {
	it, err := ctx.GetStub().GetStateByRange("", "")
	if err != nil {
		return nil, err
	}
	defer it.Close()

	assets := []*Asset{}
	for it.HasNext() {
		kv, err := it.Next()
		if err != nil {
			return nil, err
		}
		var asset Asset
		if err := json.Unmarshal(kv.Value, &asset); err != nil {
			return nil, err
		}
		assets = append(assets, &asset)
	}
	return assets, nil
}

func callerIdentity(ctx contractapi.TransactionContextInterface) (string, string, error) {
	id, err := ctx.GetClientIdentity().GetID()
	if err != nil {
		return "", "", fmt.Errorf("falha ao obter a identidade do cliente: %w", err)
	}
	msp, err := ctx.GetClientIdentity().GetMSPID()
	if err != nil {
		return "", "", fmt.Errorf("falha ao obter o MSP do cliente: %w", err)
	}
	return id, msp, nil
}

// dataHash é calculado sobre os campos imutáveis do ativo, de modo que o
// token no Ethereum referencie de forma verificável o registro de origem.
func dataHash(a *Asset) string {
	payload, _ := json.Marshal(struct {
		ID          string `json:"id"`
		Description string `json:"description"`
		Owner       string `json:"owner"`
		OwnerMSP    string `json:"ownerMSP"`
	}{a.ID, a.Description, a.Owner, a.OwnerMSP})
	sum := sha256.Sum256(payload)
	return hex.EncodeToString(sum[:])
}

func putAsset(ctx contractapi.TransactionContextInterface, a *Asset) error {
	raw, err := json.Marshal(a)
	if err != nil {
		return err
	}
	return ctx.GetStub().PutState(a.ID, raw)
}

func emit(ctx contractapi.TransactionContextInterface, name string, a *Asset) error {
	payload, err := json.Marshal(BridgeEvent{
		AssetID:      a.ID,
		Owner:        a.Owner,
		OwnerMSP:     a.OwnerMSP,
		EthRecipient: a.EthRecipient,
		DataHash:     a.DataHash,
		LockRef:      a.LockTxID,
		TxID:         ctx.GetStub().GetTxID(),
	})
	if err != nil {
		return err
	}
	return ctx.GetStub().SetEvent(name, payload)
}
