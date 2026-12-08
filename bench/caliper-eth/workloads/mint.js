'use strict';
const crypto = require('crypto');
const { WorkloadModuleBase } = require('@hyperledger/caliper-core');

/**
 * Linha de base Ethereum: mint direto no BridgedAsset pela conta com
 * BRIDGE_ROLE, sem a ponte. Cada transação usa assetId e lockRef únicos.
 */
class MintWorkload extends WorkloadModuleBase {
    async submitTransaction() {
        const assetId = `cal-${this.roundArguments.runId}-${this.workerIndex}-${this.txIndex++}`;
        const lockRef = '0x' + crypto.createHash('sha256').update(assetId).digest('hex');
        await this.sutAdapter.sendRequests({
            contract: 'bridged',
            verb: 'mint',
            args: [this.roundArguments.recipient, assetId, '0x' + '11'.repeat(32), lockRef],
            readOnly: false,
        });
    }

    async initializeWorkloadModule(workerIndex, totalWorkers, roundIndex, roundArguments, sutAdapter, sutContext) {
        await super.initializeWorkloadModule(workerIndex, totalWorkers, roundIndex, roundArguments, sutAdapter, sutContext);
        this.txIndex = 0;
    }
}

module.exports.createWorkloadModule = () => new MintWorkload();
