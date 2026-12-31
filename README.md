# OpenProcesson

**OpenProcesson is a self-hostable diagram editor for people and AI agents.** Import a Mermaid flowchart, drag its shapes into place, then ask an agent over MCP to add a missing branch to the same diagram.

[**Try Live Demo (No Sign-in)**](https://openprocesson.tgtrader.cc/demo) · [Website](https://openprocesson.tgtrader.cc/) · [Workspace (Google Sign-in)](https://openprocesson.tgtrader.cc/diagrams) · [中文快速开始](#中文快速开始) · [Editable example](docs/checkout.json) · [Mermaid import](#import-a-mermaid-flowchart) · [Connect an agent](#connect-an-agent) · [Self-host](#run-locally)

![OpenProcesson 22-second demo: import the Order checkout Mermaid flowchart, drag shapes on the canvas, let an AI agent insert Send receipt over MCP, and refresh the same edit URL to see the updated diagram.](docs/demo.gif)

## Edit the diagram above

What happens to reserved stock if a customer walks away at checkout? Follow the red branch to see where the stock goes back on sale. Then change the handoff on the green branch.

1. Open the [**interactive demo**](https://openprocesson.tgtrader.cc/demo) (no sign-in required — edits stay in your browser). Or download [checkout.json](docs/checkout.json), sign in to the [workspace](https://openprocesson.tgtrader.cc/diagrams) with Google, and choose **Import**.
2. Double-click **Notify warehouse**, type `Send pick list`, and press `Enter`. Once signed in, you can also select that shape and ask the optional assistant to give the step a blue border.
3. Choose **Export**. Use **PNG** for a review, **SVG** for slides, or **Editable JSON** to give someone a copy they can open and change.

Manual edits, Mermaid import, templates, and exports work in your browser without a model key. The interface defaults to English. Choose **中文** to switch to Simplified Chinese.

![Order checkout in OpenProcesson. The payment decision branches into shipping and cancellation. Notify warehouse is selected for a targeted edit.](docs/screenshots/editor.png)

## Import a Mermaid flowchart

In the editor (or the [live demo](https://openprocesson.tgtrader.cc/demo)), choose **Insert → Mermaid diagram**, paste this flow, and select **OK**. OpenProcesson creates nine editable shapes and eight connectors matching [checkout.json](docs/checkout.json). Try dragging **Release stock** or double-clicking **No** to rename the branch, then name the diagram `Order checkout` to continue straight into the [MCP example](#connect-an-agent) below.

```text
flowchart TD
order(Order placed) --> hold[Reserve stock] --> paid{Paid in 15 min?}
paid -->|Yes| confirm[Confirm order] --> warehouse[Notify warehouse] --> shipped(Shipped)
paid -->|No| cancel[Cancel order] --> release[Release stock] --> closed(Closed)
```

You can also import a `.mmd`, `.mermaid`, or `.txt` file from the workspace. The importer supports basic `graph` and `flowchart` syntax in the `TD`, `TB`, `BT`, `LR`, and `RL` directions, with parentheses, brackets, or braces for nodes and directed arrows with optional labels.

<details>
<summary>Canvas controls and shortcuts</summary>

| Action | How to do it |
| --- | --- |
| Add a shape | Drag from the library or click a shape to place it in the center. **More shapes** manages categories. **Themes** sets the appearance of new shapes. |
| Connect shapes | Drag from a blue port until the connector snaps to the target. You can also press `L`, then click the source and target. Drag to empty space to choose a new shape. Press `Esc` to cancel. |
| Adjust a connector | Select it and drag an endpoint to reconnect. Right-click to change its route, arrows, or direction. Press `Shift+J` to toggle line jumps. |
| Edit text | Double-click a shape or connector. Press `Enter` to apply or `Esc` to cancel. Use `Shift+Enter` for a new line inside a shape. |
| Pan and zoom | Hold Space or both mouse buttons and drag to pan. Scroll to zoom. On a trackpad, pan with two fingers and pinch to zoom. |
| Arrange shapes | Drag to select an area or use `Shift`-click to toggle individual shapes. Right-click to group, align, or distribute. **Auto layout** arranges shapes in layers based on connections. |
| Reuse a selection | Press `Ctrl+D` to duplicate or `Delete` to remove. Copying and pasting on the canvas preserves internal connectors. Right-click and choose **Add to my shapes** to reuse a selection across diagrams. |
| Undo and redo | Press `Ctrl+Z` to undo or `Ctrl+Y` to redo. |

Right-click a shape to replace or lock it, change its stacking order, reuse styles, add notes and comments, or export the selection. **Copy shape link** takes a reader directly to that node. The canvas shows up to two lines per node. The JSON retains the full text.

Right-click the canvas to insert an image. Equations in annotations are plain text. Use the **Style** panel to adjust the selection or canvas background.

</details>

## Connect an agent

OpenProcesson includes a Model Context Protocol (MCP) server. A connected agent can find a diagram by name, read its latest version, and edit it in place. **The edit link stays the same.**

In the workspace, choose **Connect agent → Copy setup instructions**. Paste them into an MCP client that supports OAuth. Check the account, client, callback site, and permissions in your browser, then choose **Allow access**.

Try this after importing the checkout example.

> Find “Order checkout” in my workspace. Show me its PNG preview and edit link. Which path releases stock?

Once you have checked the preview, ask for a specific change.

> In that same diagram, insert “Send receipt” immediately after “Confirm order”. Keep the timeout path in place. Show me the updated preview.

Save any open edits before the agent starts. Refresh the editor afterward to see the new version. You can restore a snapshot from **Version history** or revoke the connection under **Connect agent**.

<details>
<summary>MCP tools, revisions, and authorization</summary>

For manual setup, add the site's `/mcp` endpoint as a Streamable HTTP server. The client needs dynamic client registration (DCR) and the authorization code flow with PKCE S256.

| Tool | Usage |
| --- | --- |
| `list_folders` | List folders and their parents in the personal workspace. |
| `create_diagram` | Supply `title` and either `graph` or `prompt`. Omit node coordinates for automatic layout. The default location is **My files / MCP**. Set `folderId: null` to save at the root. |
| `find_diagrams` | Search by name to recover a diagram ID, even in a new conversation. |
| `get_diagram` | Supply `id` to read the latest version, shapes, connectors, and PNG preview. |
| `edit_diagram` | Supply the existing `id`, latest `version`, and either `changes` or `prompt`. If versions conflict, read and review the latest diagram before trying again. |

- Direct `graph` and `changes` requests use no OpenProcesson AI quota. A `prompt` calls the site's model and counts toward your quota.
- Give each create or edit operation a unique `requestId`. Reuse the ID and parameters for network retries. After a failed generation that consumed quota, use a fresh ID to generate again. If only the preview failed, retry `get_diagram`.
- Exchange the single-use authorization code and PKCE verifier for tokens. Call MCP with `Authorization: Bearer <access_token>`. Access tokens last up to one hour. Renew them with rotating refresh tokens and authorize again after 30 days. PNG downloads require a valid access token for the same account.
- Register a separate client for each host and operating system user. The `POST /oauth/register` JSON body accepts `hostname` (up to 253 characters) and `username` (up to 128). Alternatively, pass ASCII values in `X-OpenProcesson-Hostname` and `X-OpenProcesson-Username`. You can fill in missing values on the authorization page. These fields identify connections and make them searchable.

Codex accepts these headers through `http_headers`. For mcporter, register with `redirect_uris: ["http://127.0.0.1/callback"]`, then set `oauthClientId` to the returned `client_id`.

</details>

## Start from a template

Open **New from template** and search for `System Architecture` or `系统架构图`. Select **Use template** and rename **Messaging service** to match your stack. To build your own layout, choose **New → Blank flowchart** and drag shapes from the library.

This repository includes **18 original templates across 12 categories**, from swimlanes and sequence diagrams to mind maps and release plans. The hosted gallery may have a different selection.

![Template gallery showing a storefront architecture, a checkout decision, a booking sequence, a launch mind map, and other editable examples](docs/screenshots/templates.png)

<details>
<summary>Language settings and a drawing assistant example</summary>

Search built-in templates in English or Simplified Chinese. The language button is available on the sign-in page, workspace, editor, and admin console. Your browser remembers the choice for a year. Switching saves pending edits and reloads the editor. Existing diagrams keep their original text.

With the assistant enabled, start a blank diagram and describe the handoffs.

> Draw an expense reimbursement swimlane diagram with columns for the employee, department manager, and finance team. If the manager rejects a claim, the employee adds the missing documents and resubmits it. Finance pays approved claims.

</details>

## Manage and reuse diagrams

Click a file to open it in a new tab. Click a folder to browse it in the current tab.

Search for text inside a diagram even if you forget its file name. For example, search for `Reserve stock` and click the matching checkout diagram to jump to that step. Search also covers file names, connector labels, notes, and comments.

- Organize projects in folders and add frequent diagrams to **Favorites**. Use the checkboxes in **My files** to **move or copy several files together**.
- Right-click a file and select **Save as template**. Reuse it under **New from template → My templates**.
- Open **Version history** from the file menu to restore a snapshot. Recover deleted files from **Trash**.

![The personal workspace with project folders, diagram thumbnails, and two files selected for a bulk move or copy](docs/screenshots/workspace.png)

## Run locally

Use **Node.js 22.17 or later** and a **Google web application client ID** for personal sign-in. Manual drawing, templates, and Mermaid import work without an AI model.

Create a web application client in Google Auth Platform and add `http://localhost:4173` to its authorized JavaScript origins. Then run the following commands with your client ID.

```bash
git clone https://github.com/smartian1/OpenProcesson.git
cd OpenProcesson
npm ci
export GOOGLE_CLIENT_ID="your-client-id.apps.googleusercontent.com"
npm start
```

Open the [local workspace](http://localhost:4173/diagrams). Your first Google sign-in creates an account. Open the [local admin console](http://localhost:4173/admin) to set an admin password and manage models, usage, and backups. Switching roles signs the previous role out of that browser.

OpenProcesson uses React, Ant Design, and SVG in the browser and Fastify, TypeScript, and Node's built-in SQLite on the server. Run `npm run check` for type checking and `npm test` for tests.

<details>
<summary>Configure the drawing assistant</summary>

Under **Models** in the admin console, enter the full URL of a Chat Completions compatible endpoint, its model ID, and an API key if needed. Select **Save draft**, **Test connection**, then **Set as default** after a successful test. You can also set `MODEL_URL` and `MODEL_NAME` before startup, plus `MODEL_KEY` for Bearer authentication.

- Model endpoints can use public HTTPS or a local loopback address. For keys saved in the console, Windows uses DPAPI. On other systems, provide a 32-byte `model-key` file in the directory specified by `CREDENTIALS_DIRECTORY`. After changing a URL, bind the key to the new endpoint or clear it.
- The assistant sends the request, the last three conversation turns, and editable shapes and connectors to the model. A shape selection limits edits to those shapes and their internal connectors. Connections across the selection boundary are protected. Select a single connector to edit it independently.
- The default limit is 20 requests per user per day, resetting at midnight in Beijing. Requests sent to the model count even if they fail. Change the limit in **Drawing settings** or set it to `0` to disable generation.

</details>

<details>
<summary>Self-hosting, sign-in, and account management</summary>

- The server listens on `127.0.0.1:4173` by default. If you change `PORT`, update the Google client's authorized origin too.
- For HTTPS, register the public origin with Google and set `OPENPROCESSON_WEB_ORIGIN` to the same origin, such as `https://openprocesson.example.com`. **Set this before upgrading** if your installation relied on the previous default hostname. The server accepts proxied HTTPS requests only for the configured origin.
- Adapt the domain (including the escaped origin pattern), certificate paths, and upstream port in the [Nginx example](deploy/openprocesson-https). Keep the language scripts, OAuth discovery, authorization, token, and MCP routes available. Install a Chinese font such as Noto Sans CJK SC on the server for PNG previews.
- Include `docs/checkout.json`, `docs/screenshots/editor.png` and `docs/social-preview.png` when packaging the server, public assets and built UI. The demo and public pages use these files at runtime.
- To set the first admin password over HTTPS, run `node --import tsx server/admin-code.ts` on the server with the same data directory as the service. The single-use code expires in 15 minutes.
- Personal workspaces use the Google Identity Services popup. The server verifies the signature, issuer, audience, expiration, and one-time nonce. Google's `sub` identifies each account. Files, reusable shapes, and history belong to that account.
- Administrators can search by name or full email address, review usage, and disable or enable accounts. Disabling an account immediately revokes sessions and agent connections while retaining files.

</details>

<details>
<summary>Autosave, backups, and migration</summary>

- The editor saves after two idle seconds by default. Adjust the delay in **Drawing settings**. During continuous editing, it saves every 30 seconds. Press `Ctrl+S` or return to the workspace to save immediately. If versions conflict, export JSON to keep local changes, then refresh and compare.
- Each diagram has its own edit link and revision number. The first visit fits it to the canvas. Later visits restore the zoom level. Zoom changes do not create content revisions.
- The database defaults to `data/openprocesson.db`. Set `OPENPROCESSON_DATA` to choose a data directory. Each JSON-encoded diagram, including embedded images, can be up to 1.95 MB.
- On upgrade, point the service and the admin helper at the existing data directory. OpenProcesson opens an existing `openprocess.db` or `processoff.db` in place, including its SQLite journal files. If the directory contains several recognized databases, startup stops so you can select the intended one. Keep your service account, file permissions and model key when adapting the deployment examples.
- The `OPENPROCESSON_` settings and `X-OpenProcesson-*` registration headers take precedence. Older installations can still use the `OPENPROCESS_` or `PROCESSOFF_` prefixes for `DATA` and `WEB_ORIGIN`, and the `X-OpenProcess-*` or `X-ProcessOff-*` headers. Keep the same public origin to reuse your agent authorizations.
- The admin console can create, verify, and restore library backups containing diagrams, folders, templates, reusable shapes, history, and drawing settings. A restore first backs up the current library. Store model credentials and the admin password separately.
- The initial migration backs up and imports the legacy `document.json`. It archives old accounts and related records, preserves file ownership, and invalidates old passwords and personal keys. New Google accounts start with an empty workspace. Unassigned diagrams stay hidden from personal accounts.

</details>

## 中文快速开始

[OpenProcesson 中文主页](https://openprocesson.tgtrader.cc/zh)

**OpenProcesson 是一个可自托管的流程图编辑器，同时面向人与 AI Agent。** 把 Mermaid 流程图导入为可拖拽编辑的节点，再通过 MCP 让 AI 在**同一个编辑链接**上原地增量修改，支持导出 PNG / SVG / 可编辑 JSON。

- **免登录在线试画**：打开 [在线示例](https://openprocesson.tgtrader.cc/demo?lang=zh-CN) 即可直接拖拽节点、双击改字、体验 `插入 → Mermaid 绘图` 与导出（修改保存在本地浏览器，无需登录）。
- **个人云端空间与 MCP 协同**：访问 [工作台](https://openprocesson.tgtrader.cc/diagrams)（需 Google 登录），导入 [Order checkout 示例](docs/checkout.json) 或上述 Mermaid 流程图并命名为 `Order checkout`，点击 **连接 Agent** 获取 OAuth MCP 配置，即可向 AI 发送指令：
  > 在 `Order checkout` 的 `Confirm order` 和 `Notify warehouse` 之间插入 `Send receipt`，保留超时释放库存的分支，返回更新后的预览和编辑链接。
- **本地自托管**（需要 Node.js 22.17+ 与 Google Web Client ID；手动绘图、模板与 Mermaid 导入无需配置模型密钥）：

```bash
git clone https://github.com/smartian1/OpenProcesson.git
cd OpenProcesson
npm ci
export GOOGLE_CLIENT_ID="your-client-id.apps.googleusercontent.com"
npm start
```

点击页面右上角 **中文** 按钮可随时切换简体中文界面。

## License

The [MIT License](LICENSE) covers the original OpenProcesson code and the examples created for this repository, including the starter templates and [checkout diagram](docs/checkout.json). Third-party dependencies retain their own licenses. The hosted service may contain additional templates and user content outside this repository.
