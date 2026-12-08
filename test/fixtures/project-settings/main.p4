#include <core.p4>
#include <tna.p4>
#include <pair.p4>

control Check(inout pair_t p) {
    apply {
#ifdef WIDE
        if (p.a == p.b) {
            p.a = 0;
        }
#endif
    }
}

parser Pairs(packet_in pkt, out pair_t p) {
    state start {
        pkt.extract(p);
        transition select(p.a) {
            1: accept;
        }
    }
    state lost {
        transition accept;
    }
}
