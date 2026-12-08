'use strict';
const { WorkloadModuleBase } = require('@hyperledger/caliper-core');

/**
 * Linha de base Fabric: LockAsset sobre ativos criados na rodada anterior
 * (mesmos ids, mesma ordem). Mede o custo local do bloqueio, sem a ponte.
 */
class LockAssetWorkload extends WorkloadModuleBase {
    async submitTransaction() {
        const id = `cal-${this.roundArguments.runId}-${this.workerIndex}-${this.txIndex++}`;
        await this.sutAdapter.sendRequests({
            contractId: 'asset',
            contractFunction: 'LockAsset',
            contractArguments: [id, this.roundArguments.ethRecipient],
            readOnly: false,
        });
    }

    async initializeWorkloadModule(workerIndex, totalWorkers, roundIndex, roundArguments, sutAdapter, sutContext) {
        await super.initializeWorkloadModule(workerIndex, totalWorkers, roundIndex, roundArguments, sutAdapter, sutContext);
        this.txIndex = 0;
    }
}

module.exports.createWorkloadModule = () => new LockAssetWorkload();
