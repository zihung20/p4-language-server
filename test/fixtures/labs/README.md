# Lab program fixtures

Real v1model programs used as a parse-and-bind regression corpus by
`test/parser.test.ts` and `test/analysis.test.ts`. Every file here must parse
and bind with no errors; they are frozen copies, not live working files.

Taken from the University of Twente ANET P4 Lab
(https://gitlab.utwente.nl/anet/p4labs-2023), licensed under the Apache
License, Version 2.0 (see `LICENSE` in this directory). The lab itself derives
from the p4lang tutorials (https://github.com/p4lang/tutorials).

| File | Origin | Exercises |
|---|---|---|
| `base_basic.p4` | `base_code/basic.p4` | the unmodified skeleton |
| `basic.p4` + `basic.p4info.txt` | `assignments/basic/basic.p4` and `build/basic.p4.p4info.txt` | basic forwarding, with the P4Info `p4c` generated from it as ground truth for control-plane names |
| `basic_tunnel.p4` | `assignments/basic_tunnel/basic.p4` | an extra header, a multi-arm `select`, two tables |
| `load_balance.p4` | `assignments/load_balance/load_balance.p4` | `hash`, ECMP, TCP header |
| `firewall.p4` | `assignments/firewall/firewall.p4` | `register`, a bloom filter, `direction`-keyed tables |
