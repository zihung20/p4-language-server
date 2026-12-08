import type { Problem, Severity } from './problem.js';

interface CodeInfo {
	/** Unless `rules` in p4project.json sets another. */
	readonly severity: Severity;
	readonly meaning: string;
}

const error = (meaning: string): CodeInfo => ({ severity: 'error', meaning });
const warning = (meaning: string): CodeInfo => ({ severity: 'warning', meaning });

/** Every code the server reports itself, with its severity and meaning; the docs list them from here. */
export const CODES = {
	preprocessor: error('An `#include` file is missing, or a `#define` or `#if` is malformed.'),
	'preprocessor-warning': warning('A `#warning`, an unknown directive, or an `#if` that cannot be evaluated.'),
	syntax: error('The code does not parse as P4.'),
	'unknown-name': error('A name is used that is never declared.'),
	'use-before-declaration': error('A name is used above its declaration; P4 reads declarations in order.'),
	'unknown-type': error('A type is used that is never declared.'),
	'unknown-member': error('A field or method that the header, struct or extern does not have.'),
	'unknown-state': error('A transition goes to a parser state that does not exist.'),
	'unknown-action': error('A table names an action that does not exist.'),
	'unknown-match-kind': error('A table key uses a match kind, such as `exact`, that is not declared.'),
	'action-not-listed': error("A table's entries or default use an action missing from its `actions` list."),
	'not-a-method': error('A field is called like a method.'),
	'duplicate-declaration': error('Two declarations in one scope have the same name.'),
	'statement-placement': error('A statement where P4 does not allow it, such as `return` in a parser.'),
	'ambiguous-cast': warning('`(T)` reads as a value in parentheses, but `T` is a type; a cast needs `(T)(x)`.'),
	'missing-start-state': error('A parser has no `start` state.'),
	'missing-transition': warning('A parser state does not end with a `transition`, so it rejects the packet.'),
	'unreachable-state': warning('No transition leads to this parser state, so it never runs.'),
	'non-terminating-state': warning('This parser state can never reach `accept` or `reject`.'),
	'select-no-default': warning('A `select` has no `default` case, so unmatched packets are rejected.'),
	'unreachable-select-arm': warning('A `select` case comes after `default`, so it never matches.'),
	'duplicate-select-arm': warning('A `select` case repeats an earlier label, so it never matches.'),
	'duplicate-extract': warning('One state extracts the same header twice; the second overwrites the first.'),
	'unguarded-header-read': warning('A header field is read where the header may not be valid.'),
	'header-not-emitted': warning('A header is parsed but never emitted, so it is dropped from the packet.'),
	'dead-emit': warning('A header is emitted but never extracted or set valid, so the emit writes nothing.'),
	'emit-order': warning('Headers are emitted in a different order than the parser extracts them.')
};

export type Code = keyof typeof CODES;

/** A problem the server finds itself; `CODES` gives its severity. */
export interface P4Problem extends Omit<Problem, 'severity'> {
	readonly code: Code;
}
