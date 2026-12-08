# Project status

The extension covers what its author needs for their own P4 work, and grows with
that.

## Accuracy

The extension helps you read and move around P4 code. Whether a program is valid
is for the real compiler to say. It runs on save, and when it disagrees with the
extension, the compiler is right.

The [device rules](./diagnostics#device-problems) are few and unchecked against
the real compilers. To add or fix one, [write a pack](/contributing/writing-a-pack).

## Code review

The author has reviewed the important parts, such as the overall architecture.
Lower-level code, including the tests and build tools, has not been reviewed.
The tests pass, but may miss mistakes or check the wrong thing.
