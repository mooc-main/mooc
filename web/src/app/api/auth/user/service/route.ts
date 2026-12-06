import { parseToken } from "@/middlewares/jwt"
import { connectDB, User } from "@mooc/db-shared"
import { findOneDoc } from "@mooc/db-shared/src/utils/database/actions"
import { NextRequest, NextResponse } from "next/server"

export async function POST(req: NextRequest) {
  const { token } = await req.json()
  let userId: string | undefined

  try {
    userId = await parseToken(token)
  } catch {
    return NextResponse.json({ success: false, message: '登录已过期，请重新登录' }, { status: 401 })
  }

  if (!userId) {
    return NextResponse.json({ success: false, message: '登录状态无效，请重新登录' }, { status: 401 })
  }

  await connectDB()
  const userInfo = await findOneDoc(User, { _id: userId })
  if (userInfo?._id) {
    return NextResponse.json({
      success: true,
      data: userInfo
    })
  }

  return NextResponse.json({ success: false, message: '当前用户不存在' }, { status: 403 })
}
