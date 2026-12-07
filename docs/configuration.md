# Configuration

`pi install` runs Shellmode with its defaults. To change them, load it through Pi's SDK:

```bash
npm install pi-shellmode
```

```ts
import { createAgentSession, DefaultResourceLoader, getAgentDir } from "@earendil-works/pi-coding-agent";
import { createShellmodeExtension } from "pi-shellmode/src/index.ts";

const resourceLoader = new DefaultResourceLoader({
	cwd: process.cwd(),
	agentDir: getAgentDir(),
	extensionFactories: [createShellmodeExtension({ declare: ["edit", "write"], outputCap: { maxBytes: 20_480, maxLines: 512 } })],
});
await resourceLoader.reload();
const { session } = await createAgentSession({ resourceLoader });
```

Run it with a TypeScript loader such as `tsx`, because Node does not strip types under `node_modules`.

| Option | Default | Effect |
|---|---|---|
| `declare` | `[]` | Tools the model still sees next to its shell, such as `edit`. Declared tools stay callable from the shell too, through `tool` or their MCP server's command. Name `tool_search` or `codemode` here to keep them. |
| `outputCap` | 256 lines, 10 KiB | Longer output keeps its start and end, and names a file with all of it. `false` turns the cap off. |
