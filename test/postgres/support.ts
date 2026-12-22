import { randomUUID } from "node:crypto"
import pg from "pg"
import type { SqlClient } from "../../src/postgres/index.ts"
import { createPostgresDesignRepository, postgresSchemaSql } from "../../src/postgres/index.ts"

export function pool(max = 10): pg.Pool {
  const url = process.env.MORPHEUS_TEST_DATABASE_URL
  if (!url) throw new Error("MORPHEUS_TEST_DATABASE_URL is not set")
  return new pg.Pool({ connectionString: url, max })
}

/** `SqlClient` over node-postgres, as a host would write it. */
export function pgClient(source: pg.Pool): SqlClient {
  return {
    query: async (text, values) => ({ rows: (await source.query(text, values ? [...values] : [])).rows }),
    transaction: async run => {
      const connection = await source.connect()
      try {
        await connection.query("BEGIN")
        const result = await run({
          query: async (text, values) => ({ rows: (await connection.query(text, values ? [...values] : [])).rows }),
          transaction: () => Promise.reject(new Error("nested transactions are not used")),
        })
        await connection.query("COMMIT")
        return result
      } catch (error) {
        await connection.query("ROLLBACK")
        throw error
      } finally {
        connection.release()
      }
    },
  }
}

/** A fresh schema per repository, so tests never share rows. */
export async function freshSchema(source: pg.Pool): Promise<string> {
  const schema = `morpheus_test_${randomUUID().replaceAll("-", "")}`
  await source.query(postgresSchemaSql(schema))
  return schema
}

export async function freshRepository(source: pg.Pool) {
  const schema = await freshSchema(source)
  return { schema, repository: createPostgresDesignRepository(pgClient(source), { schema }) }
}
