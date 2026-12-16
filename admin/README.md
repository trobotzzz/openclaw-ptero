# Universal Startup Loader (Hosting Administrator)

This loader is an optional one-time Egg/image integration for providers whose existing startup order cannot start the repository's `index.js` directly.

## What it solves

The loader runs before the application entrypoint. It:

1. Reads the four Git variables and resolves the repository's default branch when branch is blank.
2. Uses Git shallow clone as the primary download method when Git is available.
3. Uses the GitHub Archive API and built-in Node.js fetch/zlib as the fallback; no curl, wget, unzip, or Git is required for this fallback.
4. Validates the downloaded tree has a root `package.json` and `index.js`.
5. Deploys from staging, preserving the user's `openclaw-ptero.json`, SSL files, and `.openclaw-data`.
6. Starts the repository launcher in the foreground and forwards stop signals.

The repository is fetched from GitHub only after the loader has started. Therefore this loader is not a workaround for a Startup Command that never invokes it.

## One-time provider setup

1. Place `universal-startup-loader.js` in a path available inside the container image, for example `/opt/pterodactyl/universal-startup-loader.js`. This path is an example; the hosting administrator chooses and maintains it.
2. Confirm the container image provides Node.js 22+ for the loader. The application launcher subsequently checks the stricter OpenClaw requirement: Node.js 24.16+ on 24.x or 26.1+ on 26.x.
3. Configure the Egg startup template to invoke the shared loader after allocating/mounting `/home/container`, for example:

   ```sh
   node /opt/pterodactyl/universal-startup-loader.js
   ```

4. Ensure no Egg-level `npm start`, `node index.js`, or package.json preflight runs before the loader has cloned/placed the project. If the Egg performs a preflight before invoking startup, move that check after the loader or use an Egg/image template that invokes the loader first.
5. Make sure the four Git variables are passed into the container environment.
6. Make sure the Pterodactyl allocation is passed as `SERVER_PORT` (or another alias recognized by the launcher).

After this one-time provider configuration, an ordinary Client account only sets the Git variables and presses Start.

## User variables

| Variable | Example |
|---|---|
| Git Repo Address | `https://github.com/trobotzzz/openclaw-ptero` |
| Install Branch | `main` (can be blank to use the default branch) |
| Git Username | blank for public repo |
| Git Access Token | blank for public repo |

For a private repo, use a least-privilege token with repository Contents read permission. The loader passes it to Git askpass or the GitHub API without putting it in a clone URL or writing it to the repository. It is never logged intentionally. Note that process environment is visible to privileged host processes; protect the container and logs accordingly.

## Important compatibility boundary

This is a provider integration, not a client-side trick. It cannot bypass:

- a startup command that never invokes the loader;
- an Egg preflight that fails before the repository can be downloaded and before the loader is executed;
- a read-only container or missing ability to run Node;
- an unavailable Node 22+ loader runtime, or application runtime lower than the current OpenClaw minimum;
- a network policy that blocks GitHub API/archive traffic.

If the Egg's Startup Command is fixed and the provider will not change it, a Client cannot install this loader into the image or execute it before that fixed command. Use the normal Egg Git clone flow instead if the Egg already clones this repository before checking/running `package.json`.

## Operational notes

- Source downloads are staged under the Node.js temporary directory and checked before deployment.
- Archive extraction rejects absolute paths and traversal entries, limits archive size, skips links/device entries, and caps the extracted file count.
- The old tree is not deleted before the new tree has been downloaded and checked.
- The loader preserves local deployment configuration and persistent OpenClaw state.
- Git clone uses a shallow checkout. If it fails, the loader attempts the GitHub Archive fallback.
- A GitHub 4xx response (for example invalid token, nonexistent repository, or invalid branch) is not silently treated as a successful deployment.
- Runtime and persistent OpenClaw state are separate from the Git checkout.

## Test status

The helper functions are covered by repository unit tests. Real Egg startup order, container mounts, private repository authentication and provider networking must be tested by the hosting provider against its own image and Egg.
