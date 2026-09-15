/**
 * Hand-written documentation for the v1model architecture (`v1model.p4`), the
 * one the BMv2 `simple_switch` target implements.
 *
 * The declarations in `v1model.p4` are accurate but terse -- `bit<9> egress_spec`
 * says nothing about when it may be assigned or how it differs from
 * `egress_port`. These notes fill that gap. Symbols not listed here still get a
 * useful hover from their declaration; this only adds the prose the source
 * cannot carry.
 *
 * Keys are matched as `owner.member` for members of a known type, or as a bare
 * name for top-level externs and functions.
 */
export interface CuratedDoc {
	/** Short summary, shown first. */
	readonly summary: string;
	/** Optional caveat or comparison, shown after the summary. */
	readonly note?: string;
}

export const V1MODEL_DOCS: Readonly<Record<string, CuratedDoc>> = {
	// --------------------------------------------------------- standard_metadata

	'standard_metadata_t.ingress_port': {
		summary: 'The port the packet arrived on. Read-only.',
		note: 'Set by the architecture before the parser runs.'
	},
	'standard_metadata_t.egress_spec': {
		summary: 'The port the packet should leave by. Assign this in ingress to forward a packet.',
		note:
			'This is the one to write. `egress_port` is the read-only value the architecture ' +
			'derives from it, and is only meaningful in egress. Leaving `egress_spec` unset, or ' +
			'setting it to the drop port via `mark_to_drop`, drops the packet.'
	},
	'standard_metadata_t.egress_port': {
		summary: 'The port the packet is leaving by. Read-only, and only valid in egress.',
		note: 'Assigning to it has no effect. Set `egress_spec` in ingress instead.'
	},
	'standard_metadata_t.instance_type': {
		summary:
			'Why this packet instance exists: normal, ingress clone, egress clone, recirculated, ' +
			'or resubmitted.',
		note: 'Compare against the `PKT_INSTANCE_TYPE_*` constants declared in v1model.p4.'
	},
	'standard_metadata_t.packet_length': {
		summary: 'Length of the received packet in bytes.',
		note: 'Only reliable for packets that arrived on a port; not for recirculated or cloned ones.'
	},
	'standard_metadata_t.enq_timestamp': {
		summary: 'Time the packet was enqueued, in microseconds. Egress only.'
	},
	'standard_metadata_t.enq_qdepth': {
		summary: 'Queue depth at the moment the packet was enqueued. Egress only.'
	},
	'standard_metadata_t.deq_timedelta': {
		summary: 'Microseconds the packet spent in the queue. Egress only.'
	},
	'standard_metadata_t.deq_qdepth': {
		summary: 'Queue depth at the moment the packet was dequeued. Egress only.'
	},
	'standard_metadata_t.ingress_global_timestamp': {
		summary: 'Timestamp in microseconds, taken when the packet entered the pipeline.'
	},
	'standard_metadata_t.egress_global_timestamp': {
		summary: 'Timestamp in microseconds, taken when egress processing began.'
	},
	'standard_metadata_t.mcast_grp': {
		summary:
			'Multicast group to replicate the packet to. Set it in ingress to multicast; ' +
			'the group itself is configured by the control plane.',
		note: 'A non-zero value overrides `egress_spec`.'
	},
	'standard_metadata_t.egress_rid': {
		summary: 'Replication id, distinguishing the copies produced by a multicast group. Egress only.'
	},
	'standard_metadata_t.checksum_error': {
		summary: '1 when a `verify_checksum` call in the verify-checksum control failed.',
		note: 'Readable from ingress onwards.'
	},
	'standard_metadata_t.parser_error': {
		summary: 'The error the parser signalled, or `error.NoError`.',
		note:
			'Set when the parser transitions to `reject`, whether from a failed `verify` or from ' +
			'running out of packet. Check it at the top of ingress.'
	},
	'standard_metadata_t.priority': {
		summary: 'Queue priority for the packet.'
	},

	// ------------------------------------------------------------ extern functions

	mark_to_drop: {
		summary: 'Marks the packet to be dropped at the end of the current pipeline stage.',
		note:
			'Takes `standard_metadata` as its argument in P4_16 v1model. It works by setting ' +
			'`egress_spec` to the drop port, so a later assignment to `egress_spec` undoes it.'
	},
	hash: {
		summary:
			'Computes `base + (H(data) % max)` into the first argument, using the given algorithm.',
		note:
			'Signature: `hash(out O result, in HashAlgorithm algo, in T base, in D data, in M max)`. ' +
			'`data` is usually a tuple literal of the fields to hash, written `{ a, b, c }`.'
	},
	random: {
		summary: 'Writes a uniformly random value in `[lo, hi]` to its output argument.'
	},
	truncate: {
		summary: 'Truncates the outgoing packet to the given length in bytes.'
	},
	digest: {
		summary: 'Sends a message to the control plane, for learning MAC addresses and the like.',
		note: 'The receiver id must match what the control plane subscribed to.'
	},
	clone: {
		summary: 'Clones the packet to a mirroring session, carrying no metadata with it.',
		note: 'Use `clone3` (or `clone_preserving_field_list`) to carry metadata to the clone.'
	},
	clone3: {
		summary: 'Clones the packet to a mirroring session, preserving the given metadata.',
		note: 'Superseded by `clone_preserving_field_list` in newer versions of v1model.'
	},
	resubmit: {
		summary: 'Sends the packet back to the start of ingress, preserving the given metadata.'
	},
	recirculate: {
		summary: 'Sends the packet, as deparsed, back through the whole pipeline from the parser.'
	},
	update_checksum: {
		summary: 'Recomputes a checksum over the given field list and writes it into the target field.',
		note:
			'Signature: `update_checksum(in bool condition, in T data, inout O checksum, HashAlgorithm algo)`. ' +
			'The `condition` is normally `hdr.x.isValid()`, so the checksum is only written when the ' +
			'header is present. Belongs in the compute-checksum control, which runs after egress.'
	},
	verify_checksum: {
		summary: 'Checks a checksum and sets `standard_metadata.checksum_error` when it does not match.',
		note: 'Belongs in the verify-checksum control, which runs between the parser and ingress.'
	},
	update_checksum_with_payload: {
		summary: 'Like `update_checksum`, but also covers the packet payload. Used for TCP and UDP.'
	},
	verify_checksum_with_payload: {
		summary: 'Like `verify_checksum`, but also covers the packet payload.'
	},
	log_msg: {
		summary: 'Writes a message to the BMv2 log. Debugging aid; has no effect on the packet.'
	},

	// ----------------------------------------------------------------- extern types

	register: {
		summary: 'An array of values persisting across packets, indexed by the data plane.',
		note:
			'`register<T>(size) name;` declares one. Use `name.read(out T value, in bit<32> index)` ' +
			'and `name.write(in bit<32> index, in T value)`. Registers are the state behind ' +
			'bloom filters, counters kept in the data plane, and flow tracking.'
	},
	counter: {
		summary: 'An array of counters the control plane reads, indexed explicitly by the data plane.',
		note: '`counter(size, CounterType.packets_and_bytes) name;` then `name.count(index)`.'
	},
	direct_counter: {
		summary: 'A counter attached to a table, incremented automatically on every hit.',
		note: 'Bind it with the table\'s `counters` property; it needs no explicit index.'
	},
	meter: {
		summary: 'An array of meters implementing a two-rate three-colour marker (RFC 2698).'
	},
	direct_meter: {
		summary: 'A meter attached to a table, executed automatically on every hit.'
	},
	action_profile: {
		summary: 'Shares one set of action parameters across many table entries.'
	},
	action_selector: {
		summary: 'An action profile that picks a member by hashing selected fields, for ECMP and LAG.'
	},

	// ------------------------------------------------------------------ core.p4

	'packet_in.extract': {
		summary: 'Reads the next bits of the packet into a header, marking it valid.',
		note:
			'The two-argument form `extract(hdr, sizeInBits)` is for headers containing a `varbit`. ' +
			'Extracting past the end of the packet transitions the parser to `reject` with ' +
			'`error.PacketTooShort`.'
	},
	'packet_in.lookahead': {
		summary: 'Reads the next bits without advancing the cursor, so they can be examined first.',
		note: 'Written `packet.lookahead<bit<8>>()`; the type argument gives the width.'
	},
	'packet_in.advance': {
		summary: 'Skips the given number of bits without storing them.'
	},
	'packet_in.length': {
		summary: 'Length of the packet in bytes.',
		note: 'Not supported by every target, BMv2 included. Prefer `standard_metadata.packet_length`.'
	},
	'packet_out.emit': {
		summary: 'Appends a header to the outgoing packet, but only if that header is valid.',
		note:
			'Emit order is wire order. A parsed header that is never emitted is silently dropped ' +
			'from the packet.'
	},

	// -------------------------------------------------------------------- enums

	'HashAlgorithm.crc32': { summary: 'CRC-32. The usual choice for ECMP and load balancing.' },
	'HashAlgorithm.crc32_custom': { summary: 'CRC-32 with a control-plane-supplied polynomial.' },
	'HashAlgorithm.crc16': { summary: 'CRC-16.' },
	'HashAlgorithm.crc16_custom': { summary: 'CRC-16 with a control-plane-supplied polynomial.' },
	'HashAlgorithm.random': { summary: 'A random value, ignoring the input data.' },
	'HashAlgorithm.identity': { summary: 'The input data itself, truncated to the output width.' },
	'HashAlgorithm.csum16': {
		summary: "The 16-bit one's complement sum used by IPv4, TCP and UDP.",
		note: 'This is the algorithm to pass to `update_checksum` for an IPv4 header checksum.'
	},
	'HashAlgorithm.xor16': { summary: 'A 16-bit XOR fold.' },

	'CounterType.packets': { summary: 'Counts packets only.' },
	'CounterType.bytes': { summary: 'Counts bytes only.' },
	'CounterType.packets_and_bytes': { summary: 'Counts both packets and bytes.' },

	'CloneType.I2E': { summary: 'Clone from ingress to egress.' },
	'CloneType.E2E': { summary: 'Clone from egress to egress.' },

	// ------------------------------------------------------------------ package

	V1Switch: {
		summary: 'The v1model pipeline. Its six arguments are the stages, in the order they run.',
		note:
			'`V1Switch(parser, verifyChecksum, ingress, egress, computeChecksum, deparser) main;`\n\n' +
			'The verify-checksum control runs between the parser and ingress; the compute-checksum ' +
			'control runs between egress and the deparser.'
	}
};

/** Built-in methods every header, header union and header stack provides. */
export const BUILTIN_METHOD_DOCS: Readonly<Record<string, CuratedDoc>> = {
	isValid: {
		summary: 'Returns whether the header is currently valid.',
		note: 'Reading a field of an invalid header returns undefined data rather than faulting.'
	},
	setValid: {
		summary: 'Marks the header valid. Its fields keep whatever they contained.',
		note: 'Assign every field afterwards; an emitted header with unset fields writes garbage.'
	},
	setInvalid: {
		summary: 'Marks the header invalid, so the deparser will not emit it.'
	},
	push_front: {
		summary: 'Shifts a header stack towards higher indices, making room at index 0.'
	},
	pop_front: {
		summary: 'Shifts a header stack towards lower indices, discarding the front entries.'
	},
	minSizeInBits: { summary: 'Minimum size of the type in bits, as a compile-time constant.' },
	minSizeInBytes: { summary: 'Minimum size of the type in bytes, as a compile-time constant.' },
	maxSizeInBits: { summary: 'Maximum size of the type in bits, as a compile-time constant.' },
	maxSizeInBytes: { summary: 'Maximum size of the type in bytes, as a compile-time constant.' },
	next: {
		summary: 'The next unfilled entry of a header stack. Parser only.',
		note: 'Each `extract(stack.next)` advances the stack; overflowing it rejects the packet.'
	},
	last: { summary: 'The most recently filled entry of a header stack.' },
	lastIndex: { summary: 'Index of the most recently filled entry of a header stack.' },
	size: { summary: 'Number of entries in a header stack, as a compile-time constant.' },
	hit: { summary: 'True when the table lookup found a matching entry.' },
	miss: { summary: 'True when the table lookup found no matching entry.' },
	action_run: {
		summary: 'The action the table ran, for use as the subject of a `switch`.',
		note: 'Only valid as `switch (t.apply().action_run)`; it cannot be stored in a variable.'
	},
	apply: { summary: 'Runs the table lookup and executes the matched action.' }
};

/** Looks up curated documentation for `owner.member`, then for a bare `name`. */
export function curatedDoc(name: string, ownerName?: string): CuratedDoc | undefined {
	if (ownerName) {
		const qualified = V1MODEL_DOCS[`${ownerName}.${name}`];
		if (qualified) return qualified;
	}
	return V1MODEL_DOCS[name];
}
