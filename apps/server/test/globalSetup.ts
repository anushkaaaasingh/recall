import { MongoBinary } from "mongodb-memory-server";

/**
 * Runs once, before any test file. Test files start their own in-memory MongoDB in parallel;
 * on a cold cache (fresh CI runner) each would try to download the mongod binary at the same
 * time, and mongodb-memory-server's download lock can fail with "Cannot unlock file". Fetching
 * the binary here first means every file finds it already cached. With MONGOMS_SYSTEM_BINARY
 * set, this just resolves that path.
 */
export default async function setup(): Promise<void> {
  await MongoBinary.getPath();
}
