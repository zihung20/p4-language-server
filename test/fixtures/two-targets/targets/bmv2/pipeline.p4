#include <core.p4>
#include <v1model.p4>

#include "resources.p4"
#include "../../shared/top.p4"

struct metadata { verdicts_t verdicts; }

parser P(packet_in pkt, out headers hdr, inout metadata meta, inout standard_metadata_t sm) {
    state start { pkt.extract(hdr.arp); transition accept; }
}
control VC(inout headers hdr, inout metadata meta) { apply { } }
control Ig(inout headers hdr, inout metadata meta, inout standard_metadata_t sm) {
    Check() check;
    apply {
        check.apply(hdr, meta.verdicts);
        if (meta.verdicts.answer) { sm.egress_spec = sm.ingress_port; } else { mark_to_drop(sm); }
    }
}
control Eg(inout headers hdr, inout metadata meta, inout standard_metadata_t sm) { apply { } }
control CC(inout headers hdr, inout metadata meta) { apply { } }
control D(packet_out pkt, in headers hdr) { apply { pkt.emit(hdr.arp); } }

V1Switch(P(), VC(), Ig(), Eg(), CC(), D()) main;
