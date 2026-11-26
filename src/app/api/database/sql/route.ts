import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/session';
import { withExternalConnectionDatabase } from '@/lib/db/external';
import { isDestructiveQuery } from '@/lib/utils';
import { ResultSetHeader } from 'mysql2/promise';

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await request.json();
    const { connectionId, database, query, confirmed } = body;

    if (!connectionId || !database || !query) {
      return NextResponse.json({ error: 'Missing parameters' }, { status: 400 });
    }

    const connId = parseInt(connectionId);
    const sqlQuery = query.trim();

    // Check for destructive queries
    if (isDestructiveQuery(sqlQuery) && !confirmed) {
      return NextResponse.json({
        warning: true,
        message: 'This query may modify or delete data. Please confirm to execute.',
      });
    }

    const result = await withExternalConnectionDatabase(connId, user.id, database, async (conn) => {
      // The text protocol supports statements that cannot be prepared (e.g. USE, some SHOWs).
      // Rows come back as arrays so columns with the same name are not merged.
      let [rows, fields]: [any, any] = await conn.query({ sql: sqlQuery, rowsAsArray: true });

      // Stored procedures return several results; show the first one
      if (Array.isArray(fields) && Array.isArray(fields[0])) {
        rows = rows[0];
        fields = fields[0];
      }

      // Check if it's a SELECT-like query
      if (Array.isArray(rows)) {
        return {
          type: 'select',
          columns: (fields as Array<{ name: string }>).map(f => f.name),
          rows: rows as unknown[][],
          rowCount: rows.length,
        };
      }

      // It's an INSERT/UPDATE/DELETE/etc
      const header = rows as ResultSetHeader;
      return {
        type: 'command',
        affectedRows: header.affectedRows,
        insertId: header.insertId,
        message: `Query executed successfully. Affected rows: ${header.affectedRows}`,
      };
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const err = error as Error;
    if (err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    console.error('SQL execution error:', error);
    return NextResponse.json(
      { error: err.message || 'Query execution failed' },
      { status: 500 }
    );
  }
}
