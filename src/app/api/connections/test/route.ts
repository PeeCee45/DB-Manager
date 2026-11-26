import { NextRequest, NextResponse } from "next/server";
import { testConnection, getConnectionConfig } from "@/lib/db/external";
import { requireAuth } from "@/lib/auth/session";

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await request.json();

    const {
      id,
      host,
      port,
      username,
      password,
      database_name,
    } = body;

    if (!host || !username) {
      return NextResponse.json(
        {
          success: false,
          message: "Host and username are required",
        },
        { status: 400 }
      );
    }

    const parsedPort = Number(port || 3306);

    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid port",
        },
        { status: 400 }
      );
    }

    let testPassword: string = password ?? "";

    // When editing, a blank password means "keep the saved one". Only reuse it
    // for the same server and user, so it is never sent somewhere new.
    if (!testPassword && id) {
      const saved = await getConnectionConfig(Number(id), user.id);
      if (saved.host === String(host).trim() && saved.port === parsedPort && saved.username === String(username).trim()) {
        testPassword = saved.password;
      }
    }

    const result = await testConnection({
      host: String(host).trim(),
      port: parsedPort,
      username: String(username).trim(),
      password: testPassword,
      database: database_name
        ? String(database_name).trim()
        : undefined,
    });

    return NextResponse.json(result);
  } catch (error) {
    if ((error as Error).message === "Unauthorized") {
      return NextResponse.json({ success: false, message: "Please sign in again" }, { status: 401 });
    }
    console.error("Test connection error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Test failed unexpectedly",
      },
      { status: 500 }
    );
  }
}