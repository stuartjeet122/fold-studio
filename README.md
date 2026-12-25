# Fold Studio

Fold Studio is a folded-card editor built with React, TypeScript, and Vite. The preview uses Three.js to render the front and back as fixed, side-by-side panel grids with physical-size panels, paper edges, animated folds, and artwork from the same card project data used by print export. Click any preview panel to select it for image or text editing; the camera does not orbit or pan. `src/editor/three-renderer.ts` isolates the preview renderer from the editor controller and persistence layer. The preview is intended to match printed layout and artwork; screen and printer color can still vary by display, paper, and printer calibration.

The editor UI, styles, and interaction/project logic live in `src/editor/markup.html`, `src/editor/styles.css`, and `src/editor/controller.js`.

The Node server continues to provide the project and sharing APIs and persists projects under `data/`. Vite builds the frontend into `dist/`, which the Node server serves in production. PWA files live in `public/` and are copied to the build output.

## Run locally

Install dependencies with `npm install`, then run `npm run build` and `npm start` to serve the production build at `http://localhost:4173`.

For frontend development, run `npm start` in one terminal and `npm run dev` in another. Open the Vite URL (usually `http://localhost:5173`); its `/api` requests are proxied to the Node server on port `4173`.

## Run with Docker Compose

From this directory, run:

```sh
docker compose up -d --build
```

Open `http://localhost:4173`. To use another host port, set `FOLD_STUDIO_PORT` before starting the stack.

Card projects and shared-card links are stored in the persistent `fold-studio-data` Docker volume mounted at `/app/data`. Removing or updating the container does not remove that volume.

## Deploy as a Portainer stack

For Portainer to build the included Dockerfile, make the project files available in a Git repository. In Portainer, open **Stacks → Add stack → Repository**, enter the repository URL and branch, set the compose path to `docker-compose.yml`, then deploy. The multi-stage image builds the Vite frontend and keeps the runtime image limited to the Node server and production assets. Set `FOLD_STUDIO_PORT` in the stack's environment variables if port `4173` is already in use.

## Network access

`npm start` listens on all network interfaces by default. On another device on the same network, open `http://<server-LAN-IP>:4173` (or the published Docker port) to access the same server-side cards. Keep the server running and preserve the `data/` directory; Docker Compose stores it in the persistent `fold-studio-data` volume. When the server is unavailable, the browser can still use its local copy, but changes made there are not shared across devices.

The app has no user accounts or authentication, and anyone who can reach the server can read or modify its cards. Share links are public bearer links. Keep Fold Studio on a trusted private network or put it behind an authenticated reverse proxy before exposing it to the internet. Changes from multiple devices are saved one at a time, but simultaneous edits to the same project are not merged; the last save wins.
