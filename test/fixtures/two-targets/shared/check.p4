control Check(in headers hdr, inout verdicts_t verdicts) {
    action answer() {
        verdicts.answer = true;
    }

    table lookup {
        key = { hdr.arp.opcode: exact; }
        actions = { answer; NoAction; }
        size = SIZE;
        default_action = NoAction();
    }

    apply {
        if (hdr.arp.opcode == ARP_REQUEST && hdr.arp.hwType == HW_ETHERNET) {
            if (hdr.arp.protoType == TYPE_IPV4) {
                lookup.apply();
            }
        }
    }
}
