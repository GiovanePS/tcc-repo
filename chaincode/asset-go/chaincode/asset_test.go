package chaincode

import (
	"crypto/x509"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/hyperledger/fabric-chaincode-go/v2/shim"
	"github.com/hyperledger/fabric-contract-api-go/v2/contractapi"
)

// fakeStub implementa apenas os métodos do stub usados pelo contrato.
type fakeStub struct {
	shim.ChaincodeStubInterface
	txID      string
	state     map[string][]byte
	eventName string
	eventData []byte
}

func (s *fakeStub) GetState(k string) ([]byte, error) { return s.state[k], nil }
func (s *fakeStub) PutState(k string, v []byte) error { s.state[k] = v; return nil }
func (s *fakeStub) GetTxID() string                   { return s.txID }
func (s *fakeStub) SetEvent(n string, p []byte) error {
	s.eventName, s.eventData = n, p
	return nil
}

// fakeIdentity simula a identidade X.509 de quem invoca a transação.
type fakeIdentity struct {
	id, msp string
	attrs   map[string]string
}

func (i *fakeIdentity) GetID() (string, error)    { return i.id, nil }
func (i *fakeIdentity) GetMSPID() (string, error) { return i.msp, nil }
func (i *fakeIdentity) GetAttributeValue(a string) (string, bool, error) {
	v, ok := i.attrs[a]
	return v, ok, nil
}
func (i *fakeIdentity) AssertAttributeValue(a, v string) error {
	if i.attrs[a] != v {
		return fmt.Errorf("atributo %s != %s", a, v)
	}
	return nil
}
func (i *fakeIdentity) GetX509Certificate() (*x509.Certificate, error) { return nil, nil }

var (
	alice  = &fakeIdentity{id: "x509::CN=alice", msp: "Org1MSP"}
	mallet = &fakeIdentity{id: "x509::CN=mallet", msp: "Org1MSP"}
	bridge = &fakeIdentity{id: "x509::CN=bridge", msp: "Org2MSP", attrs: map[string]string{BridgeRoleAttr: BridgeRoleValue}}
)

const ethAddr = "0x1111111111111111111111111111111111111111"

func setup() (*AssetContract, *fakeStub) {
	return &AssetContract{}, &fakeStub{txID: "tx-1", state: map[string][]byte{}}
}

func as(stub *fakeStub, who *fakeIdentity) contractapi.TransactionContextInterface {
	ctx := &contractapi.TransactionContext{}
	ctx.SetStub(stub)
	ctx.SetClientIdentity(who)
	return ctx
}

func mustErr(t *testing.T, err error, contains string) {
	t.Helper()
	if err == nil || !strings.Contains(err.Error(), contains) {
		t.Fatalf("esperava erro contendo %q, obtive %v", contains, err)
	}
}

func TestCreateAsset(t *testing.T) {
	c, stub := setup()
	a, err := c.CreateAsset(as(stub, alice), "asset1", "Certificado")
	if err != nil {
		t.Fatal(err)
	}
	if a.Owner != alice.id || a.OwnerMSP != "Org1MSP" || a.Status != StatusActive || len(a.DataHash) != 64 {
		t.Fatalf("ativo inesperado: %+v", a)
	}
	_, err = c.CreateAsset(as(stub, alice), "asset1", "Outro")
	mustErr(t, err, "já existe")
}

func TestLockAsset(t *testing.T) {
	c, stub := setup()
	c.CreateAsset(as(stub, alice), "asset1", "Certificado")

	_, err := c.LockAsset(as(stub, mallet), "asset1", ethAddr)
	mustErr(t, err, "somente o dono")

	_, err = c.LockAsset(as(stub, alice), "asset1", "0xnao-e-endereco")
	mustErr(t, err, "endereço Ethereum inválido")

	a, err := c.LockAsset(as(stub, alice), "asset1", ethAddr)
	if err != nil {
		t.Fatal(err)
	}
	if a.Status != StatusLocked || a.EthRecipient != ethAddr {
		t.Fatalf("ativo inesperado: %+v", a)
	}

	if stub.eventName != EventAssetLocked {
		t.Fatalf("evento inesperado: %s", stub.eventName)
	}
	var evt BridgeEvent
	json.Unmarshal(stub.eventData, &evt)
	if evt.AssetID != "asset1" || evt.EthRecipient != ethAddr || evt.DataHash != a.DataHash || evt.TxID != "tx-1" || evt.LockRef != "tx-1" {
		t.Fatalf("payload inesperado: %+v", evt)
	}

	_, err = c.LockAsset(as(stub, alice), "asset1", ethAddr)
	mustErr(t, err, "não está ACTIVE")
}

func TestUnlockAsset(t *testing.T) {
	c, stub := setup()
	c.CreateAsset(as(stub, alice), "asset1", "Certificado")

	_, err := c.UnlockAsset(as(stub, bridge), "asset1", "tx-lock")
	mustErr(t, err, "não está LOCKED")

	stub.txID = "tx-lock"
	c.LockAsset(as(stub, alice), "asset1", ethAddr)
	stub.txID = "tx-unlock"

	_, err = c.UnlockAsset(as(stub, alice), "asset1", "tx-lock")
	mustErr(t, err, "somente a identidade da ponte")

	_, err = c.UnlockAsset(as(stub, bridge), "asset1", "tx-outro")
	mustErr(t, err, "não corresponde")

	a, err := c.UnlockAsset(as(stub, bridge), "asset1", "tx-lock")
	if err != nil {
		t.Fatal(err)
	}
	if a.Status != StatusActive || a.EthRecipient != "" || a.LockTxID != "" || a.Owner != alice.id {
		t.Fatalf("ativo deveria voltar ACTIVE ao dono original: %+v", a)
	}

	var evt BridgeEvent
	json.Unmarshal(stub.eventData, &evt)
	if stub.eventName != EventAssetUnlocked || evt.EthRecipient != ethAddr || evt.LockRef != "tx-lock" {
		t.Fatalf("evento inesperado: %s %+v", stub.eventName, evt)
	}
}

// Um pedido de devolução antigo (replay) não pode desbloquear uma travessia nova.
func TestUnlockReplayRejected(t *testing.T) {
	c, stub := setup()
	c.CreateAsset(as(stub, alice), "asset1", "Certificado")
	stub.txID = "lock-A"
	c.LockAsset(as(stub, alice), "asset1", ethAddr)
	c.UnlockAsset(as(stub, bridge), "asset1", "lock-A")
	stub.txID = "lock-B"
	c.LockAsset(as(stub, alice), "asset1", ethAddr)

	_, err := c.UnlockAsset(as(stub, bridge), "asset1", "lock-A")
	mustErr(t, err, "não corresponde")
}

func TestDataHashIndependsOfStatus(t *testing.T) {
	c, stub := setup()
	created, _ := c.CreateAsset(as(stub, alice), "asset1", "Certificado")
	locked, _ := c.LockAsset(as(stub, alice), "asset1", ethAddr)
	if created.DataHash != locked.DataHash {
		t.Fatal("hash dos dados não deve mudar com o bloqueio")
	}
}
