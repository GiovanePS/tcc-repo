package main

import (
	"log"

	"github.com/giovane/tcc/chaincode/asset-go/chaincode"
	"github.com/hyperledger/fabric-contract-api-go/v2/contractapi"
)

func main() {
	cc, err := contractapi.NewChaincode(&chaincode.AssetContract{})
	if err != nil {
		log.Panicf("erro ao criar o chaincode: %v", err)
	}
	if err := cc.Start(); err != nil {
		log.Panicf("erro ao iniciar o chaincode: %v", err)
	}
}
