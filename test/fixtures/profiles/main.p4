#include <core.p4>
#ifdef PROFILE_SMALL
const int TABLE_SIZE = 16;
#else
const int TABLE_SIZE = 1024;
#endif
