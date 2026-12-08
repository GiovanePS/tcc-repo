#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
CHANNEL=${CHANNEL:-tccchannel}
CC_NAME=${CC_NAME:-asset}
CC_VERSION=${CC_VERSION:-1.0}
CC_SEQUENCE=${CC_SEQUENCE:-1}

[ -d "$DIR/fabric-samples" ] || "$DIR/setup.sh"
export PATH="$DIR/fabric-samples/bin:$PATH"
cd "$DIR/fabric-samples/test-network"

./network.sh up createChannel -c "$CHANNEL" -ca

ORG2="$PWD/organizations/peerOrganizations/org2.example.com"
BRIDGE_MSP="$ORG2/users/bridge@org2.example.com/msp"
export FABRIC_CA_CLIENT_HOME="$ORG2"
fabric-ca-client register --caname ca-org2 --id.name bridge --id.secret bridgepw \
  --id.type client --id.attrs 'tcc.role=bridge:ecert' \
  --tls.certfiles "$PWD/organizations/fabric-ca/org2/ca-cert.pem"
fabric-ca-client enroll -u https://bridge:bridgepw@localhost:8054 --caname ca-org2 \
  -M "$BRIDGE_MSP" --tls.certfiles "$PWD/organizations/fabric-ca/org2/ca-cert.pem"
cp "$ORG2/msp/config.yaml" "$BRIDGE_MSP/config.yaml"

./network.sh deployCC -c "$CHANNEL" -ccn "$CC_NAME" -ccp "$DIR/../../chaincode/asset-go" \
  -ccl go -ccv "$CC_VERSION" -ccs "$CC_SEQUENCE"
