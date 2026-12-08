import type { Rule } from '../types.js';
import type { ControlView, ProgramView } from '../programView.js';

/**
 * v1model carries user metadata from ingress to egress; Tofino does not (egress
 * has its own metadata unless fields are bridged). A read in egress of a field
 * ingress writes works on BMv2 and silently reads garbage on Tofino.
 */
export const ingressMetadataInEgress: Rule = {
	id: 'v1model/ingress-metadata-in-egress',
	description: 'Egress reads a metadata field that ingress writes; Tofino would need it bridged.',
	defaultSeverity: 'off',
	check(program, report) {
		const ingress = program.controls.filter((c) => c.role === 'ingress');
		const egress = program.controls.filter((c) => c.role === 'egress');
		const written = new Set(ingress.flatMap((c) => metadataPaths(program, c, 'write')));
		for (const control of egress) {
			for (const access of program.memberAccesses(control)) {
				const path = withoutParam(access.path, control);
				if (access.role === 'read' && path && written.has(path)) {
					report(access.span, `\`${access.path}\` is written in ingress; on Tofino egress needs it bridged.`);
				}
			}
		}
	}
};

function metadataPaths(program: ProgramView, control: ControlView, role: 'read' | 'write'): string[] {
	return program
		.memberAccesses(control)
		.filter((a) => a.role === role)
		.map((a) => withoutParam(a.path, control))
		.filter((p): p is string => p !== undefined);
}

/** `meta.x.y` → `x.y` when `meta` is the control's user-metadata parameter (its second). */
function withoutParam(path: string, control: ControlView): string | undefined {
	const param = control.decl.params[1]?.name.text;
	if (!param || !path.startsWith(`${param}.`)) {
		return undefined;
	}
	return path.slice(param.length + 1);
}
