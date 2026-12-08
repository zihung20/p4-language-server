header arp_t {
    bit<16> hwType;
    bit<16> protoType;
    bit<16> opcode;
}

struct headers {
    arp_t arp;
}

struct verdicts_t {
    bool answer;
}

const bit<16> ARP_REQUEST = 1;
const bit<16> HW_ETHERNET = 1;
const bit<16> TYPE_IPV4 = 0x0800;

#include "check.p4"
