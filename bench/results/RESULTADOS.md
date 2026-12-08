# Resultados dos experimentos

Gerado por `bench/analyze.py`.

Configuração principal das figuras: transporte `ws` do conector Ethereum na ponte.

## Ponta-a-ponta (gerador de carga)

| transporte | periodo_bloco_s | direcao | taxa_envio_tps | enviadas | concluidas | vazao_tps | lat_media_s | lat_p50_s | lat_p95_s | lat_max_s |
|---|---|---|---|---|---|---|---|---|---|---|
| http | 2 | ida | 1 | 100 | 100 | 0.98 | 2.68 | 2.91 | 4.04 | 4.13 |
| http | 2 | ida | 5 | 100 | 100 | 4.7 | 2.31 | 2.31 | 3.2 | 3.25 |
| http | 2 | ida | 10 | 100 | 100 | 8.68 | 2.55 | 2.55 | 3.42 | 3.52 |
| http | 2 | ida | 20 | 100 | 100 | 12.11 | 5.43 | 5.54 | 7.15 | 7.74 |
| http | 12 | ida | 1 | 100 | 100 | 0.93 | 7.56 | 7.81 | 12.83 | 13.86 |
| http | 12 | ida | 5 | 100 | 100 | 4.12 | 8.35 | 8.35 | 13.27 | 14.25 |
| http | 12 | ida | 10 | 100 | 100 | 5.02 | 6.55 | 5.94 | 12.41 | 12.9 |
| http | 12 | ida | 20 | 100 | 100 | 7.92 | 10.13 | 10.13 | 12.35 | 12.6 |
| http | 2 | volta | 1 | 100 | 100 | 0.94 | 7.72 | 7.65 | 11.14 | 11.27 |
| http | 2 | volta | 5 | 100 | 100 | 3.58 | 8.98 | 8.76 | 12.37 | 13.12 |
| http | 2 | volta | 10 | 100 | 100 | 4.28 | 13.86 | 14.21 | 18.59 | 19.1 |
| http | 2 | volta | 20 | 100 | 100 | 4.14 | 15.9 | 15.73 | 18.2 | 19.51 |
| http | 12 | volta | 1 | 100 | 100 | 0.81 | 21.37 | 21.33 | 26.65 | 28.54 |
| http | 12 | volta | 5 | 100 | 100 | 2.29 | 26.62 | 26.52 | 31.58 | 32.5 |
| http | 12 | volta | 10 | 100 | 100 | 2.57 | 33.72 | 33.77 | 37.78 | 38.26 |
| http | 12 | volta | 20 | 100 | 100 | 2.54 | 36.63 | 36.51 | 38.71 | 39.06 |
| ws | 2 | ida | 1 | 100 | 100 | 0.98 | 2.69 | 2.94 | 4.11 | 4.16 |
| ws | 2 | ida | 5 | 100 | 100 | 4.69 | 2.38 | 2.38 | 3.26 | 3.33 |
| ws | 2 | ida | 10 | 100 | 100 | 8.54 | 2.14 | 2.14 | 3.48 | 3.7 |
| ws | 2 | ida | 20 | 100 | 100 | 10.63 | 5.69 | 5.71 | 7.14 | 7.39 |
| ws | 12 | ida | 1 | 100 | 100 | 0.93 | 7.21 | 7.33 | 12.8 | 13.84 |
| ws | 12 | ida | 5 | 100 | 100 | 4.02 | 7.75 | 7.95 | 12.44 | 12.85 |
| ws | 12 | ida | 10 | 100 | 100 | 4.63 | 7.06 | 6.65 | 13.12 | 13.61 |
| ws | 12 | ida | 20 | 100 | 100 | 7.86 | 10.24 | 10.24 | 12.46 | 12.71 |
| ws | 2 | volta | 1 | 100 | 100 | 0.96 | 4.68 | 4.61 | 6.46 | 6.68 |
| ws | 2 | volta | 5 | 100 | 100 | 4.2 | 4.7 | 4.7 | 5.62 | 5.82 |
| ws | 2 | volta | 10 | 100 | 100 | 4.52 | 11.74 | 11.65 | 14.61 | 14.84 |
| ws | 2 | volta | 20 | 100 | 100 | 5.37 | 15.51 | 15.57 | 16.91 | 17.08 |
| ws | 12 | volta | 1 | 100 | 100 | 0.82 | 20.75 | 20.76 | 25.77 | 26.97 |
| ws | 12 | volta | 5 | 100 | 100 | 2.38 | 26.31 | 26.27 | 31.34 | 32.33 |
| ws | 12 | volta | 10 | 100 | 100 | 2.58 | 33.44 | 33.51 | 37.67 | 38.17 |
| ws | 12 | volta | 20 | 100 | 100 | 2.58 | 36.03 | 35.95 | 38.03 | 38.36 |


## Decomposição média por etapa (s)

Ida: s1 = Fabric (envio do lock → detecção pela ponte), s2 = ponte (verificação e envio do mint), s3 = Ethereum (inclusão do mint, até a observação pelo cliente). Volta: s1 = Ethereum (requestReturn → detecção), s2 = burn, s3 = unlock no Fabric (até a observação). s1+s2+s3 = latência média.

| transport | direction | period | rate | s1 | s2 | s3 |
|---|---|---|---|---|---|---|
| http | ida | 2 | 1 | 1.21 | 0.18 | 1.29 |
| http | ida | 2 | 5 | 0.95 | 0.63 | 0.73 |
| http | ida | 2 | 10 | 0.5 | 0.63 | 1.43 |
| http | ida | 2 | 20 | 0.68 | 2.7 | 2.05 |
| http | ida | 12 | 1 | 1.19 | 0.19 | 6.18 |
| http | ida | 12 | 5 | 0.95 | 0.64 | 6.77 |
| http | ida | 12 | 10 | 0.49 | 0.66 | 5.4 |
| http | ida | 12 | 20 | 0.72 | 2.82 | 6.59 |
| http | volta | 2 | 1 | 3.29 | 1.79 | 2.64 |
| http | volta | 2 | 5 | 3.03 | 2.87 | 3.08 |
| http | volta | 2 | 10 | 3.73 | 3.96 | 6.17 |
| http | volta | 2 | 20 | 4.21 | 3.71 | 7.98 |
| http | volta | 12 | 1 | 9.19 | 10.36 | 1.82 |
| http | volta | 12 | 5 | 9.8 | 10.81 | 6.0 |
| http | volta | 12 | 10 | 10.82 | 11.13 | 11.76 |
| http | volta | 12 | 20 | 14.02 | 10.23 | 12.38 |
| ws | ida | 2 | 1 | 1.21 | 0.18 | 1.3 |
| ws | ida | 2 | 5 | 0.96 | 0.63 | 0.79 |
| ws | ida | 2 | 10 | 0.5 | 0.66 | 0.98 |
| ws | ida | 2 | 20 | 0.77 | 3.19 | 1.73 |
| ws | ida | 12 | 1 | 1.19 | 0.18 | 5.84 |
| ws | ida | 12 | 5 | 0.95 | 0.61 | 6.19 |
| ws | ida | 12 | 10 | 0.5 | 0.63 | 5.93 |
| ws | ida | 12 | 20 | 0.79 | 3.12 | 6.33 |
| ws | volta | 2 | 1 | 1.08 | 2.1 | 1.5 |
| ws | volta | 2 | 5 | 1.05 | 2.3 | 1.35 |
| ws | volta | 2 | 10 | 1.5 | 2.77 | 7.46 |
| ws | volta | 2 | 20 | 1.17 | 3.3 | 11.04 |
| ws | volta | 12 | 1 | 6.53 | 12.4 | 1.82 |
| ws | volta | 12 | 5 | 6.93 | 13.19 | 6.19 |
| ws | volta | 12 | 10 | 6.93 | 14.47 | 12.04 |
| ws | volta | 12 | 20 | 9.49 | 14.23 | 12.31 |


## Gas médio por operação

| direction | gas_ponte_medio | gas_usuario_medio |
|---|---|---|
| ida | 193415.0 |  |
| volta | 54863.0 | 55416.0 |


## Linhas de base (Caliper)

| rede | periodo_bloco_s | rodada | sucesso | falha | taxa_envio_tps | lat_max_s | lat_min_s | lat_media_s | vazao_tps |
|---|---|---|---|---|---|---|---|---|---|
| Fabric |  | create-asset-1tps | 200 | 0 | 1.0 | 2.13 | 0.04 | 1.34 | 1.0 |
| Fabric |  | lock-asset-1tps | 200 | 0 | 1.0 | 2.05 | 0.03 | 1.23 | 1.0 |
| Fabric |  | create-asset-5tps | 200 | 0 | 5.1 | 1.71 | 0.03 | 0.84 | 5.0 |
| Fabric |  | lock-asset-5tps | 200 | 0 | 5.1 | 1.65 | 0.03 | 0.84 | 5.0 |
| Fabric |  | create-asset-10tps | 200 | 0 | 10.1 | 0.85 | 0.03 | 0.44 | 10.1 |
| Fabric |  | lock-asset-10tps | 200 | 0 | 10.1 | 0.84 | 0.03 | 0.43 | 10.1 |
| Fabric |  | create-asset-20tps | 200 | 0 | 20.2 | 0.58 | 0.03 | 0.26 | 20.1 |
| Fabric |  | lock-asset-20tps | 200 | 0 | 20.2 | 0.45 | 0.03 | 0.24 | 20.1 |
| Fabric |  | create-asset-50tps | 200 | 0 | 50.5 | 0.21 | 0.02 | 0.12 | 50.0 |
| Fabric |  | lock-asset-50tps | 200 | 0 | 50.5 | 0.21 | 0.03 | 0.12 | 50.0 |
| Fabric |  | create-asset-100tps | 200 | 0 | 101.0 | 0.13 | 0.02 | 0.06 | 99.8 |
| Fabric |  | lock-asset-100tps | 200 | 0 | 101.0 | 0.12 | 0.02 | 0.07 | 99.6 |
| Ethereum | 2.0 | mint-1tps | 200 | 0 | 1.0 | 2.02 | 0.02 | 1.03 | 1.0 |
| Ethereum | 2.0 | mint-5tps | 200 | 0 | 5.0 | 2.03 | 0.03 | 1.02 | 4.9 |
| Ethereum | 2.0 | mint-10tps | 200 | 0 | 10.1 | 2.04 | 0.03 | 1.03 | 9.5 |
| Ethereum | 2.0 | mint-20tps | 200 | 0 | 20.1 | 2.04 | 0.03 | 1.04 | 18.0 |
| Ethereum | 12.0 | mint-1tps | 200 | 0 | 1.0 | 11.79 | 0.63 | 6.28 | 1.0 |
| Ethereum | 12.0 | mint-5tps | 200 | 0 | 5.0 | 12.04 | 0.12 | 6.3 | 4.1 |
| Ethereum | 12.0 | mint-10tps | 200 | 0 | 10.1 | 12.02 | 0.04 | 6.65 | 8.0 |
| Ethereum | 12.0 | mint-20tps | 200 | 0 | 20.1 | 12.06 | 0.04 | 6.94 | 15.4 |


## Sobrecarga da ponte na ida

`ponte_medida_direta_s` = etapa s2 (detecção → envio do mint), medida pela própria ponte; `sobrecarga_s` = ponta-a-ponta − (LockAsset + mint das linhas de base), sensível à fase do bloco.

| periodo_bloco_s | taxa_envio_tps | lat_ponta_a_ponta_s | ponte_medida_direta_s | lock_fabric_s | mint_ethereum_s | soma_linhas_de_base_s | sobrecarga_s | sobrecarga_pct |
|---|---|---|---|---|---|---|---|---|
| 2 | 1 | 2.69 | 0.18 | 1.23 | 1.03 | 2.26 | 0.43 | 19.0 |
| 2 | 5 | 2.38 | 0.63 | 0.84 | 1.02 | 1.86 | 0.52 | 28.0 |
| 2 | 10 | 2.14 | 0.66 | 0.43 | 1.03 | 1.46 | 0.68 | 46.6 |
| 2 | 20 | 5.69 | 3.19 | 0.24 | 1.04 | 1.28 | 4.41 | 344.5 |
| 12 | 1 | 7.21 | 0.18 | 1.23 | 6.28 | 7.51 | -0.3 | -4.0 |
| 12 | 5 | 7.75 | 0.61 | 0.84 | 6.3 | 7.14 | 0.61 | 8.5 |
| 12 | 10 | 7.06 | 0.63 | 0.43 | 6.65 | 7.08 | -0.02 | -0.3 |
| 12 | 20 | 10.24 | 3.12 | 0.24 | 6.94 | 7.18 | 3.06 | 42.6 |


## Custo de uma leitura no Fabric (`bench/micro-read.sh`)

| via | N | ms_por_leitura_sequencial | ms_total_concorrente |
|---|---|---|---|
| Fabric Gateway | 50 | 3.3 | 39 |
| conector Fabric do Cacti | 50 | 68.9 | 2885 |

