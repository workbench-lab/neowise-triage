import { createTriageServer } from "./app.mjs";

const server = createTriageServer();

server.listen(Number(process.env.PORT || 3000), "127.0.0.1", () => {
  const { port } = server.address();
  console.log(`Listening on http://127.0.0.1:${port}`);
});
