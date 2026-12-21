# Fold Studio

Fold Studio is a no-dependency card editor with server-side project storage.

## Run with Docker Compose

From this directory, run:

```sh
docker compose up -d --build
```

Open `http://localhost:4173`. To use another host port, set `FOLD_STUDIO_PORT` before starting the stack.

Card projects and shared-card links are stored in the persistent `fold-studio-data` Docker volume. Removing or updating the container does not remove that volume.

## Deploy as a Portainer stack

For Portainer to build the included Dockerfile, make these project files available in a Git repository:

- `Dockerfile`
- `docker-compose.yml`
- `index.html`
- `server.js`
- `package.json`

In Portainer, open **Stacks → Add stack → Repository**, enter the repository URL and branch, set the compose path to `docker-compose.yml`, then deploy. The stack builds the image and creates the persistent storage volume automatically. Set `FOLD_STUDIO_PORT` in the stack's environment variables if port `4173` is already in use.

## Network access

The container listens on all interfaces so Docker can publish its port. The app has no user accounts or authentication, and share links are public bearer links. Keep it on a trusted network or put it behind an authenticated reverse proxy before exposing it to the internet.
