#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
TN="$DIR/fabric-samples/test-network"
T="$TN/organizations"
export PATH="$DIR/fabric-samples/bin:$PATH" FABRIC_CFG_PATH="$DIR/fabric-samples/config" CORE_PEER_TLS_ENABLED=true
CHANNEL=${CHANNEL:-tccchannel}
CC_NAME=${CC_NAME:-asset}
ORG1_CA="$T/peerOrganizations/org1.example.com/tlsca/tlsca.org1.example.com-cert.pem"
ORG2_CA="$T/peerOrganizations/org2.example.com/tlsca/tlsca.org2.example.com-cert.pem"

case "$1" in
  user1)  export CORE_PEER_LOCALMSPID=Org1MSP CORE_PEER_ADDRESS=localhost:7051 CORE_PEER_TLS_ROOTCERT_FILE="$ORG1_CA" \
                 CORE_PEER_MSPCONFIGPATH="$T/peerOrganizations/org1.example.com/users/User1@org1.example.com/msp" ;;
  bridge) export CORE_PEER_LOCALMSPID=Org2MSP CORE_PEER_ADDRESS=localhost:9051 CORE_PEER_TLS_ROOTCERT_FILE="$ORG2_CA" \
                 CORE_PEER_MSPCONFIGPATH="$T/peerOrganizations/org2.example.com/users/bridge@org2.example.com/msp" ;;
  *) echo "identidade desconhecida: $1" >&2; exit 1 ;;
esac

if [ "$2" = query ]; then
  peer chaincode query -C "$CHANNEL" -n "$CC_NAME" -c "$3"
else
  peer chaincode invoke -o localhost:7050 --ordererTLSHostnameOverride orderer.example.com --tls \
    --cafile "$T/ordererOrganizations/example.com/tlsca/tlsca.example.com-cert.pem" \
    -C "$CHANNEL" -n "$CC_NAME" \
    --peerAddresses localhost:7051 --tlsRootCertFiles "$ORG1_CA" \
    --peerAddresses localhost:9051 --tlsRootCertFiles "$ORG2_CA" \
    --waitForEvent -c "$3"
fi
