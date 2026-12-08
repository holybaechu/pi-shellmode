import { createShellmodeExtension, type ShellmodeOptions } from "pi-shellmode";

const options: ShellmodeOptions = { command: "myagent", declare: ["edit"], outputCap: { maxLines: 1 } };
export const factory = createShellmodeExtension(options);
// @ts-expect-error outputCap takes limits or false.
createShellmodeExtension({ outputCap: "x" });
