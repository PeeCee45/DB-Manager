import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/session';
import { withExternalConnectionDatabase } from '@/lib/db/external';
import { quoteIdentifier, parseEnumValues } from '@/lib/utils';
import { Connection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';

const MAX_PER_PAGE = 250;

class RequestError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

function errorResponse(error: unknown, label: string, fallback: string) {
  const err = error as Error;
  if (err.message === 'Unauthorized') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (err instanceof RequestError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  console.error(label, error);
  return NextResponse.json({ error: err.message || fallback }, { status: 500 });
}

function positiveInt(value: string | null, fallback: number, max: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, max) : fallback;
}

async function getPrimaryKeys(conn: Connection, database: string, table: string): Promise<string[]> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY'
     ORDER BY ORDINAL_POSITION`,
    [database, table]
  );
  return rows.map((r: RowDataPacket) => r.COLUMN_NAME);
}

// Binary values reach the browser as { type: "Buffer", data: [...] }
function reviveValue(value: unknown) {
  const buffer = value as { type?: unknown; data?: unknown } | null;
  if (buffer && buffer.type === 'Buffer' && Array.isArray(buffer.data)) {
    return Buffer.from(buffer.data as number[]);
  }
  return value;
}

// Matches exactly one row: every primary key column must be given
function buildKeyCondition(primaryKeys: string[], key: Record<string, unknown>) {
  if (primaryKeys.length === 0) {
    throw new RequestError('This table has no primary key, so a single row cannot be targeted safely.');
  }
  if (primaryKeys.some(column => key[column] === undefined || key[column] === null)) {
    throw new RequestError('Missing primary key value');
  }
  return {
    where: primaryKeys.map(column => `${quoteIdentifier(column)} = ?`).join(' AND '),
    values: primaryKeys.map(column => reviveValue(key[column])),
  };
}

// GET - Browse rows with pagination, search, sort
export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth();
    const { searchParams } = new URL(request.url);
    const connectionId = searchParams.get('connectionId');
    const database = searchParams.get('database');
    const table = searchParams.get('table');
    const page = positiveInt(searchParams.get('page'), 1, 1_000_000_000);
    const perPage = positiveInt(searchParams.get('perPage'), 50, MAX_PER_PAGE);
    const search = searchParams.get('search') || '';
    const sortColumn = searchParams.get('sortColumn') || '';
    const sortDirection = searchParams.get('sortDirection') || 'asc';

    if (!connectionId || !database || !table) {
      return NextResponse.json({ error: 'Missing parameters' }, { status: 400 });
    }

    const connId = parseInt(connectionId);
    const tableName = quoteIdentifier(table);
    const offset = (page - 1) * perPage;

    const result = await withExternalConnectionDatabase(connId, user.id, database, async (conn) => {
      // Get columns
      const [columnsResult] = await conn.execute<RowDataPacket[]>(
        `SELECT COLUMN_NAME, DATA_TYPE, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, COLUMN_DEFAULT, EXTRA
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
         ORDER BY ORDINAL_POSITION`,
        [database, table]
      );

      const columns = columnsResult.map((c: RowDataPacket) => ({
        name: c.COLUMN_NAME as string,
        type: c.DATA_TYPE,
        nullable: c.IS_NULLABLE,
        key: c.COLUMN_KEY,
        default: c.COLUMN_DEFAULT,
        extra: c.EXTRA,
        enumValues: c.DATA_TYPE === 'enum' ? parseEnumValues(String(c.COLUMN_TYPE)) : null,
      }));

      const primaryKeys = await getPrimaryKeys(conn, database, table);

      // Build query
      let whereClause = '';
      let queryParams: string[] = [];

      if (search) {
        whereClause = 'WHERE ' + columns
          .map(c => `${quoteIdentifier(c.name)} LIKE ?`)
          .join(' OR ');
        // Search for % and _ literally
        const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
        queryParams = columns.map(() => pattern);
      }

      // Exact count: the information_schema estimate can hide the last pages
      const [countResult] = await conn.execute<RowDataPacket[]>(
        `SELECT COUNT(*) as count FROM ${tableName} ${whereClause}`,
        queryParams
      );
      const total = Number(countResult[0].count);

      // Build sort
      let orderClause = '';
      if (sortColumn) {
        const direction = sortDirection === 'desc' ? 'DESC' : 'ASC';
        orderClause = `ORDER BY ${quoteIdentifier(sortColumn)} ${direction}`;
      }

      // LIMIT/OFFSET are validated integers; some MySQL 8 versions reject them as parameters
      const [rowsResult] = await conn.execute<RowDataPacket[]>(
        `SELECT * FROM ${tableName} ${whereClause} ${orderClause} LIMIT ${perPage} OFFSET ${offset}`,
        queryParams
      );

      return {
        columns,
        rows: rowsResult,
        total,
        primaryKeys,
        page,
        perPage,
        totalPages: Math.ceil(total / perPage),
      };
    });

    return NextResponse.json(result);
  } catch (error) {
    return errorResponse(error, 'Browse rows error:', 'Failed to load rows');
  }
}

// POST - Insert row
export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await request.json();
    const { connectionId, database, table, data } = body;

    if (!connectionId || !database || !table || !data) {
      return NextResponse.json({ error: 'Missing parameters' }, { status: 400 });
    }

    const connId = parseInt(connectionId);
    const tableName = quoteIdentifier(table);

    const columns = Object.keys(data).filter(k => data[k] !== undefined);
    const values = columns.map(k => data[k]);
    const colStr = columns.map(quoteIdentifier).join(', ');
    const placeholders = columns.map(() => '?').join(', ');

    const result = await withExternalConnectionDatabase(connId, user.id, database, async (conn) => {
      const [insertResult] = await conn.execute<ResultSetHeader>(
        `INSERT INTO ${tableName} (${colStr}) VALUES (${placeholders})`,
        values
      );

      return {
        insertId: insertResult.insertId,
        affectedRows: insertResult.affectedRows,
      };
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return errorResponse(error, 'Insert row error:', 'Failed to insert row');
  }
}

// PUT - Update row
export async function PUT(request: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await request.json();
    const { connectionId, database, table, data, key } = body;

    if (!connectionId || !database || !table || !data || !key) {
      return NextResponse.json({ error: 'Missing parameters' }, { status: 400 });
    }

    const connId = parseInt(connectionId);
    const tableName = quoteIdentifier(table);

    const result = await withExternalConnectionDatabase(connId, user.id, database, async (conn) => {
      const primaryKeys = await getPrimaryKeys(conn, database, table);
      const condition = buildKeyCondition(primaryKeys, key);

      const columns = Object.keys(data).filter(k => !primaryKeys.includes(k) && data[k] !== undefined);
      if (columns.length === 0) {
        return { affectedRows: 0 };
      }

      const setClause = columns.map(c => `${quoteIdentifier(c)} = ?`).join(', ');
      const [updateResult] = await conn.execute<ResultSetHeader>(
        `UPDATE ${tableName} SET ${setClause} WHERE ${condition.where} LIMIT 1`,
        [...columns.map(k => data[k]), ...condition.values] as (string | number | null)[]
      );

      if (updateResult.affectedRows === 0) {
        throw new RequestError('Row not found. It may have been changed or deleted.', 404);
      }

      return { affectedRows: updateResult.affectedRows };
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return errorResponse(error, 'Update row error:', 'Failed to update row');
  }
}

// DELETE - Delete row
export async function DELETE(request: NextRequest) {
  try {
    const user = await requireAuth();
    const { searchParams } = new URL(request.url);
    const connectionId = searchParams.get('connectionId');
    const database = searchParams.get('database');
    const table = searchParams.get('table');
    const keyParam = searchParams.get('key');

    if (!connectionId || !database || !table || !keyParam) {
      return NextResponse.json({ error: 'Missing parameters' }, { status: 400 });
    }

    let key: Record<string, unknown>;
    try {
      key = JSON.parse(keyParam) || {};
    } catch {
      return NextResponse.json({ error: 'Invalid row key' }, { status: 400 });
    }

    const connId = parseInt(connectionId);
    const tableName = quoteIdentifier(table);

    const result = await withExternalConnectionDatabase(connId, user.id, database, async (conn) => {
      const condition = buildKeyCondition(await getPrimaryKeys(conn, database, table), key);
      const [deleteResult] = await conn.execute<ResultSetHeader>(
        `DELETE FROM ${tableName} WHERE ${condition.where} LIMIT 1`,
        condition.values as (string | number)[]
      );

      if (deleteResult.affectedRows === 0) {
        throw new RequestError('Row not found. It may have been changed or deleted.', 404);
      }

      return { affectedRows: deleteResult.affectedRows };
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return errorResponse(error, 'Delete row error:', 'Failed to delete row');
  }
}
