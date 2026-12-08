import type { Rule } from '../rule.js';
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
		const ingress = program.controls.filter((control) => control.role === 'ingress');
		const egress = program.controls.filter((control) => control.role === 'egress');
		const writtenInIngress = new Set(ingress.flatMap((control) => metadataWrites(program, control)));
		for (const control of egress) {
			for (const access of program.memberAccesses(control)) {
				const field = metadataField(access.path, control);
				if (access.role === 'read' && field && writtenInIngress.has(field)) {
					report(access.span, `\`${access.path}\` is written in ingress; on Tofino egress needs it bridged.`);
				}
			}
		}
	}
};

function metadataWrites(program: ProgramView, control: ControlView): string[] {
	return program
		.memberAccesses(control)
		.filter((access) => access.role === 'write')
		.map((access) => metadataField(access.path, control))
		.filter((field): field is string => field !== undefined);
}

/** `meta.x.y` → `x.y` when `meta` is the control's user-metadata parameter (its second). */
function metadataField(path: string, control: ControlView): string | undefined {
	const param = control.decl.params[1]?.name.text;
	if (!param || !path.startsWith(`${param}.`)) {
		return undefined;
	}
	return path.slice(param.length + 1);
}
