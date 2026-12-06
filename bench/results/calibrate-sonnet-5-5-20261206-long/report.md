# calibrate-sonnet-5-5-20261206-long

calibrate on claude-sonnet-5-5; judge claude-sonnet-5-5; arms: baseline = main (cb96996ee773)

| task | source | solved | agent min | agent cost | judge cost |
|---|---|---|---|---|---|
| bun-sourcemap-leak | terminal-bench | False | 0.5 | $0.0468 | - |
| foodstuff-beta-activity | terminal-bench | False | 0.7 | $0.0529 | - |
| freecad-platform-drawing | terminal-bench | False | 15.5 | $1.1190 | - |
| cad-model | terminal-bench | False | 3.7 | $0.1678 | - |
| freecad-impeller | terminal-bench | False | 0.6 | $0.0452 | - |
| freecad-spring-clip | terminal-bench | False | 1.9 | $0.1470 | - |
| layout-config-recreation | terminal-bench | False | 26.0 | $1.4507 | - |
| layout-config-recreation2 | terminal-bench | - | - | - | - |
| medical-claims-processing | terminal-bench | False | 6.5 | $0.7387 | - |
| payments-pipeline-fix | terminal-bench | False | 6.0 | $0.2626 | - |
| pretrain-shard-corruption | terminal-bench | - | - | - | - |
| vllm-deepseek-streaming | terminal-bench | False | 3.1 | $0.4585 | - |
| vpp-loss-divergence | terminal-bench | True | 9.4 | $0.9844 | - |
| cargo-flight-dispatch | terminal-bench | False | 0.9 | $0.1050 | - |
| intrastat-meldung | terminal-bench | True | 4.5 | $0.7870 | - |
| nextjs-performance | terminal-bench | False | 1.6 | $0.1207 | - |

**Excluded** (no final outcome):
- layout-config-recreation2 baseline rep 1: errored, watchdog: no progress for 30 min
- pretrain-shard-corruption baseline rep 1: errored, watchdog: no progress for 30 min
