# Ponte Hyperledger Fabric ↔ Ethereum com Hyperledger Cacti

Protótipo do TCC *"Interoperabilidade entre Blockchains públicas e permissionadas: Um Protótipo de
Integração entre Hyperledger Fabric e Ethereum utilizando Hyperledger Cacti"* (UFSC — Sistemas de
Informação). A monografia (LaTeX, com o artigo SBC em `monografia/artigo/`) está em
[`monografia/`](monografia/); compile com `monografia/build.sh`.

Um ativo corporativo registrado no Fabric é **bloqueado** na origem e **espelhado** (ERC-721) no
Ethereum. O caminho inverso **queima** o token e **desbloqueia** o ativo, sempre para o dono original.

```
 Hyperledger Fabric 2.5              Nó Cacti (1 processo)                  Ethereum (Geth --dev)
┌──────────────────────┐   eventos   ┌───────────────────────────────┐        ┌──────────────────────┐
│ chaincode asset (Go) │────────────▶│ cactus-cmd-api-server 2.0.0   │  mint  │ BridgedAsset         │
│  CreateAsset         │             │  ├ conector Fabric            │───────▶│  (ERC-721 +          │
│  LockAsset  (dono)   │             │  ├ conector Ethereum          │        │   AccessControl)     │
│  UnlockAsset(ponte)  │◀────────────│  ├ keychain (X.509 + chave)   │◀───────│  requestReturn →     │
└──────────────────────┘   unlock    │  └ BLP: máquina de estados,   │  logs  │  escrow; burn (ponte)│
                                     │     SQLite, API REST          │        └──────────────────────┘
                                     └───────────────────────────────┘
```

## Estrutura

| Pasta | Conteúdo |
|---|---|
| `network/fabric` | `test-network` do fabric-samples (Fabric 2.5.16, CA 1.5.22): `setup.sh`, `up.sh`, `down.sh`, `cli.sh` |
| `network/ethereum` | Geth v1.16.9 `--dev` em Docker, contas de teste (`accounts.env`) |
| `chaincode/asset-go` | Chaincode Go + testes unitários |
| `contracts` | `BridgedAsset.sol` (Hardhat 3, OpenZeppelin 5) + testes + deploy |
| `bridge` | Nó Cacti: conectores, keychain e o BLP (`src/plugin-blp.ts`); controle via `bridge.sh` |
| `bench` | Clientes de usuário, teste ponta-a-ponta, teste de falha, gerador de carga; `caliper` (Fabric, 0.7.1) e `caliper-eth` (Ethereum, 0.6.0) |
| `scripts` | `reset-all.sh` (ambiente do zero), `down-all.sh` (derruba tudo) e `experiments.sh` (protocolo de avaliação) |
| `monografia` | Texto do TCC em LaTeX (template UFSC RN 46/2019); `./build.sh` compila via Docker |

## Pré-requisitos

Docker + Compose, Node.js ≥ 22 (testado com 24), Go ≥ 1.24, `curl`.

O `scripts/reset-all.sh` verifica essas ferramentas antes de começar e, na primeira execução,
baixa o Fabric e instala as dependências Node do projeto. O Caliper (usado só em
`scripts/experiments.sh`) é instalado automaticamente na primeira rodada das linhas de base.

## Uso

```bash
scripts/reset-all.sh                 # sobe Fabric + Geth, implanta contratos e inicia a ponte
(cd bench && npx tsx src/e2e.ts)     # travessia completa: lock → mint → requestReturn → burn → unlock
(cd bench && npx tsx src/failure.ts) # ponte parada / SIGKILL no meio: tudo conclui sem duplicidade
bridge/bridge.sh logs                # log da ponte
curl localhost:4000/api/v1/plugins/tcc-bridge/transfers   # travessias e timestamps por etapa
scripts/down-all.sh                  # para a ponte e derruba Fabric + Geth (apaga o estado das redes)
```

Testes unitários: `(cd chaincode/asset-go && go test ./...)` e `(cd contracts && npx hardhat test)`.

## Avaliação

```bash
scripts/experiments.sh               # períodos de bloco 2 s e 12 s; resultados em bench/results/
```

- **Linhas de base** (Caliper, ponte parada): `CreateAsset`/`LockAsset` no Fabric; `mint` direto no Ethereum.
- **Ponta-a-ponta** (`bench/src/load.ts`): travessias em taxa fixa; latência medida pelo cliente
  (envio na origem → observação no destino) e decomposta pelos timestamps da ponte
  (detecção, verificação, envio e confirmação no destino).

O Caliper mede um sistema por vez e não acompanha fluxos assíncronos entre redes; por isso a
travessia completa usa o gerador próprio. O Caliper 0.7 removeu o conector Ethereum, então a linha
de base Ethereum usa o Caliper 0.6.0.

## Segurança do protótipo

- `UnlockAsset` só aceita a identidade da ponte (atributo X.509 `tcc.role=bridge` emitido pela Fabric CA)
  e exige o `lockRef` (txId do bloqueio) vigente — um pedido de devolução antigo não desbloqueia uma
  travessia nova.
- `mint`/`burn` só pela conta com `BRIDGE_ROLE`, separada do administrador; `processedLocks` impede
  cunhar duas vezes o mesmo bloqueio.
- Antes de agir, o BLP sempre confere o estado on-chain de origem e de destino (os blocos do Fabric
  entregues pelo conector não informam a validade da transação).
- **Limitação assumida:** relay único e confiável (um operador). Chaves de teste públicas e
  `PluginKeychainMemory` servem apenas à rede local.
