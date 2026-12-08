#include <core.p4>
#include <tna.p4>

#include "resources.p4"
#include "../../shared/top.p4"

struct metadata { verdicts_t verdicts; }
struct emeta { }

parser IP(packet_in pkt, out headers hdr, out metadata meta, out ingress_intrinsic_metadata_t ig_intr_md) {
    state start { pkt.extract(ig_intr_md); pkt.advance(PORT_METADATA_SIZE); pkt.extract(hdr.arp); transition accept; }
}
control Ig(inout headers hdr, inout metadata meta,
           in ingress_intrinsic_metadata_t ig_intr_md,
           in ingress_intrinsic_metadata_from_parser_t ig_prsr_md,
           inout ingress_intrinsic_metadata_for_deparser_t ig_dprsr_md,
           inout ingress_intrinsic_metadata_for_tm_t ig_tm_md) {
    Check() check;
    apply {
        check.apply(hdr, meta.verdicts);
        if (meta.verdicts.answer) { ig_tm_md.ucast_egress_port = ig_intr_md.ingress_port; }
    }
}
control ID(packet_out pkt, inout headers hdr, in metadata meta, in ingress_intrinsic_metadata_for_deparser_t ig_dprsr_md) {
    apply { pkt.emit(hdr.arp); }
}
parser EP(packet_in pkt, out headers hdr, out emeta meta, out egress_intrinsic_metadata_t eg_intr_md) {
    state start { pkt.extract(eg_intr_md); transition accept; }
}
control Eg(inout headers hdr, inout emeta meta,
           in egress_intrinsic_metadata_t eg_intr_md,
           in egress_intrinsic_metadata_from_parser_t eg_prsr_md,
           inout egress_intrinsic_metadata_for_deparser_t eg_dprsr_md,
           inout egress_intrinsic_metadata_for_output_port_t eg_oport_md) { apply { } }
control ED(packet_out pkt, inout headers hdr, in emeta meta, in egress_intrinsic_metadata_for_deparser_t eg_dprsr_md) {
    apply { }
}

Pipeline(IP(), Ig(), ID(), EP(), Eg(), ED()) pipe;
Switch(pipe) main;
