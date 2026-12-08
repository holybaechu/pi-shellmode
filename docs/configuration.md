# Configuration

Set Shellmode's options under `shellmode` in Pi's settings, in `~/.pi/agent/settings.json` or in a project's `.pi/settings.json`:

```json
{
	"shellmode": {
		"command": "myagent",
		"declare": ["edit", "write"],
		"outputCap": { "maxBytes": 20480, "maxLines": 512 }
	}
}
```

The project file applies only in a project you trust, and its keys win over the global file's. Run `/reload` after you change either file. Shellmode warns at session start about a setting it cannot use, and leaves that setting out.

| Option | Default | Effect |
|---|---|---|
| `command` | `"shellmode"` | The name of the command that runs Pi tools in the shell. One word of letters, digits, `_` and `-` that starts with a letter, and no Windows device name such as `con`. In shell calls the command hides any program of that name, so Shellmode warns at session start when it finds one on `PATH`. It does not check shell functions, aliases, builtins or cmdlets, which run instead of the command. |
| `declare` | `[]` | Tools the model still sees next to its shell, such as `edit`. A declared tool that `shellmode` runs stays callable through it too. Pi's file tools, such as `edit` and `write`, never are, because the shell does their work. Name `tool_search` or `codemode` here to keep them. |
| `outputCap` | 256 lines, 10 KiB | Longer output keeps its start and end, and names a file with all of it. A limit you leave out keeps its default. `false` turns the cap off. |

## Pi's SDK

An agent built on Pi's SDK passes the same options to `createShellmodeExtension`. Each option it passes wins over the setting of the same name.

```bash
npm install pi-shellmode
```

```ts
import {
	createAgentSession,
	createCodemodeExtension,
	createMcpExtension,
	createToolSearchExtension,
	DefaultResourceLoader,
	getAgentDir,
} from "@earendil-works/pi-coding-agent";
import { createShellmodeExtension } from "pi-shellmode/src/index.ts";

const resourceLoader = new DefaultResourceLoader({
	cwd: process.cwd(),
	agentDir: getAgentDir(),
	extensionFactories: [
		createShellmodeExtension({ command: "myagent", declare: ["edit", "write"], outputCap: { maxBytes: 20_480, maxLines: 512 } }),
		// Pi's CLI loads these itself. An SDK session does not.
		createCodemodeExtension(),
		createToolSearchExtension(),
		createMcpExtension(),
	],
});
await resourceLoader.reload();
const { session } = await createAgentSession({ resourceLoader });
await session.bindExtensions({}); // emits session_start, which connects MCP servers
```

Run it with a TypeScript loader such as `tsx`, because Node does not strip types under `node_modules`.
