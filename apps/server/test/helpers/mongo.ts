import { MongoMemoryServer } from "mongodb-memory-server";

/**
 * Starts a throwaway MongoDB. Set MONGOMS_SYSTEM_BINARY to use a local mongod
 * instead of downloading one (see README "Testing").
 */
export async function startTestMongo(): Promise<{ uri: string; stop: () => Promise<void> }> {
  const server = await MongoMemoryServer.create();
  return {
    uri: server.getUri("recall-test"),
    stop: async () => {
      await server.stop();
    },
  };
}
