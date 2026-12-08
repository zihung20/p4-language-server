#include <core.p4>
#define WIDTH 16
#define FIELD(name) bit<WIDTH> name;
#define HEADER_FILE "fields.p4"
#if WIDTH > 8
const bit<8> WIDE = 1;
#else
const bit<8> NARROW = 1;
#endif
#include HEADER_FILE
#ifdef TOFINO2
#include "t2_only.p4"
#endif
header h_t {
    FIELD(a)
    FIELD(b)
}
