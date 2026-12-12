import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { handleTypesafeProxyRequest } from "@lionlang/typesafe-ai/proxy";
import { defineConfig, type Plugin } from "vite";

const createTypesafeMiddleware =
  () =>
  (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    handleTypesafeProxyRequest(req, res)
      .then((handled) => {
        if (!handled) {
          next();
        }
      })
      .catch(() => {
        if (!res.headersSent) {
          res.writeHead(502, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              error: "The TypeSafe API could not be reached.",
            })
          );
        }
      });
  };

const typesafeProxyPlugin = (): Plugin => {
  const middleware = createTypesafeMiddleware();
  return {
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    name: "lion-typesafe-api-proxy",
  };
};

export default defineConfig({
  base: "./",
  plugins: [typesafeProxyPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
});
