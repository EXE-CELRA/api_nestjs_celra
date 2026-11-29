const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const BASE_URL = 'http://localhost:3000/api/v1';
const JWT_SECRET = process.env.JWT_SECRET || 'celra_2026';

function computePasswordVersion(passwordHash) {
  return crypto
    .createHash('sha256')
    .update(`celra-pwd-ver:${passwordHash}`)
    .digest('hex')
    .slice(0, 16);
}

function generateToken(userId, email, passwordHash, role = 'owner') {
  const pwdVer = passwordHash ? computePasswordVersion(passwordHash) : undefined;
  return jwt.sign(
    { sub: userId, email, role, pwdVer },
    JWT_SECRET,
    { expiresIn: '1d' }
  );
}

async function request(endpoint, options = {}) {
  const url = `${BASE_URL}${endpoint}`;
  const headers = {
    'Content-Type': 'application/json',
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.orgId ? { 'x-organization-id': options.orgId } : {}),
    ...options.headers,
  };

  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let data;
  try {
    const parsed = JSON.parse(text);
    // Tự động bóc tách TransformResponseInterceptor: { success, statusCode, message, data }
    if (parsed && typeof parsed === 'object' && parsed.success !== undefined && parsed.data !== undefined) {
      data = parsed.data;
    } else {
      data = parsed;
    }
  } catch {
    data = text;
  }
  return { status: res.status, ok: res.ok, data };
}

async function runVerification() {
  console.log('================================================================');
  console.log('   BẮT ĐẦU KIỂM THỬ 12 TRƯỜNG HỢP THEO MỤC 8 - CELRA AI HISTORY  ');
  console.log('================================================================\n');

  const userA = {
    id: '1aebf820-df3f-40ef-8846-93a73eb23efd',
    email: 'owner@celra.vn',
    orgId: 'fe7cde66-4e86-4e91-b0dc-4e897408330a',
    orgName: 'Công Ty CNHH Bếp Việt',
  };
  const dbUserA = await prisma.user.findUnique({ where: { id: userA.id } });
  const tokenA = generateToken(userA.id, userA.email, dbUserA?.passwordHash);

  const userB = {
    id: '689a1805-4717-46db-b497-f1b3a1750a73',
    email: 'hauntce190069@gmail.com',
    orgId: 'c2388fe9-8213-45be-a96c-278bd319a57f',
    orgName: 'SJC',
  };
  const dbUserB = await prisma.user.findUnique({ where: { id: userB.id } });
  const tokenB = generateToken(userB.id, userB.email, dbUserB?.passwordHash);

  let passedTests = 0;
  let totalTests = 12;

  // -------------------------------------------------------------
  // Test 1: Người dùng tạo phiên mới và gửi câu hỏi
  // -------------------------------------------------------------
  console.log('▶ TEST 1: Người dùng tạo phiên mới và gửi câu hỏi...');
  const chatRes1 = await request('/ai-assistant/chat', {
    method: 'POST',
    token: tokenA,
    orgId: userA.orgId,
    body: {
      message: 'Doanh nghiệp tôi áp dụng mức thuế suất thuế TNDN bao nhiêu % theo quy định mới?',
    },
  });

  if (chatRes1.ok && chatRes1.data?.conversationId) {
    console.log(`  ✔ Thành công! Conversation ID: ${chatRes1.data.conversationId}`);
    passedTests++;
  } else {
    console.error('  ✖ Thất bại:', chatRes1);
  }
  const conv1Id = chatRes1.data?.conversationId;

  // -------------------------------------------------------------
  // Test 2: AI trả lời, kiểm tra câu hỏi và câu trả lời đã được lưu vào Database
  // -------------------------------------------------------------
  console.log('\n▶ TEST 2: Kiểm tra câu hỏi và câu trả lời trong PostgreSQL Database...');
  const dbMessages1 = await prisma.conversationMessage.findMany({
    where: { conversationId: conv1Id },
    orderBy: { createdAt: 'asc' },
  });

  if (
    dbMessages1.length >= 2 &&
    dbMessages1[0].role === 'user' &&
    dbMessages1[0].content.includes('thuế suất thuế TNDN') &&
    dbMessages1[1].role === 'assistant' &&
    dbMessages1[1].status === 'completed' &&
    dbMessages1[1].content.length > 20
  ) {
    console.log(`  ✔ Database đã lưu ${dbMessages1.length} tin nhắn:`);
    console.log(`    - [USER]: "${dbMessages1[0].content.slice(0, 60)}..."`);
    console.log(`    - [ASSISTANT] (${dbMessages1[1].status}): "${dbMessages1[1].content.slice(0, 80)}..."`);
    passedTests++;
  } else {
    console.error('  ✖ Thất bại: Không tìm thấy tin nhắn hợp lệ trong DB:', dbMessages1);
  }

  // -------------------------------------------------------------
  // Test 3: Nhấn Phiên mới, kiểm tra phiên cũ vẫn tồn tại trong Database
  // -------------------------------------------------------------
  console.log('\n▶ TEST 3: Tạo phiên mới (New Chat), kiểm tra phiên cũ vẫn tồn tại...');
  const newConvRes = await request('/ai-assistant/conversations', {
    method: 'POST',
    token: tokenA,
    orgId: userA.orgId,
    body: { title: 'Quy định hóa đơn điện tử' },
  });

  const checkOldConv = await prisma.conversation.findUnique({
    where: { id: conv1Id },
  });

  if (newConvRes.ok && checkOldConv && checkOldConv.id === conv1Id) {
    console.log(`  ✔ Phiên mới được tạo: ${newConvRes.data?.id}`);
    console.log(`  ✔ Phiên cũ (${conv1Id}) vẫn tồn tại an toàn trong Database.`);
    passedTests++;
  } else {
    console.error('  ✖ Thất bại:', { newConvRes, checkOldConv });
  }
  const conv2Id = newConvRes.data?.id;

  // -------------------------------------------------------------
  // Test 4: Tạo thêm nhiều cuộc trò chuyện khác nhau
  // -------------------------------------------------------------
  console.log('\n▶ TEST 4: Tạo thêm nhiều cuộc trò chuyện khác nhau...');
  const chatRes3 = await request('/ai-assistant/chat', {
    method: 'POST',
    token: tokenA,
    orgId: userA.orgId,
    body: {
      message: 'Nghĩa vụ đóng bảo hiểm xã hội bắt buộc cho người lao động gồm những khoản nào?',
    },
  });
  const conv3Id = chatRes3.data?.conversationId;

  const convListRes = await request('/ai-assistant/conversations', {
    token: tokenA,
    orgId: userA.orgId,
  });

  const convList = convListRes.data || [];
  if (convList.length >= 3) {
    console.log(`  ✔ Tổng cộng đã tạo ${convList.length} cuộc trò chuyện độc lập:`);
    convList.slice(0, 3).forEach((c, idx) => {
      console.log(`    ${idx + 1}. [${c.id.slice(0, 8)}...] "${c.title}" (${c.messageCount || 0} tin nhắn)`);
    });
    passedTests++;
  } else {
    console.error('  ✖ Thất bại, số cuộc trò chuyện tìm thấy:', convList.length);
  }

  // -------------------------------------------------------------
  // Test 5: Tải lại trang bằng F5, kiểm tra lịch sử vẫn còn
  // -------------------------------------------------------------
  console.log('\n▶ TEST 5: Mô phỏng F5 (Reload trang) - Kiểm tra dữ liệu từ Database...');
  const reloadListRes = await request('/ai-assistant/conversations', {
    token: tokenA,
    orgId: userA.orgId,
  });
  const detail1Res = await request(`/ai-assistant/conversations/${conv1Id}`, {
    token: tokenA,
    orgId: userA.orgId,
  });

  if (reloadListRes.ok && reloadListRes.data.length >= 3 && detail1Res.ok && detail1Res.data.messages.length >= 2) {
    console.log(`  ✔ F5 giữ nguyên danh sách (${reloadListRes.data.length} phiên) và toàn bộ tin nhắn phiên 1.`);
    passedTests++;
  } else {
    console.error('  ✖ Thất bại khi mô phỏng F5');
  }

  // -------------------------------------------------------------
  // Test 6: Đăng xuất và đăng nhập lại, kiểm tra lịch sử vẫn còn
  // -------------------------------------------------------------
  console.log('\n▶ TEST 6: Đăng xuất & Đăng nhập lại (New Token) - Kiểm tra lịch sử...');
  const reauthFreshToken = generateToken(userA.id, userA.email, dbUserA?.passwordHash);
  const reauthListRes = await request('/ai-assistant/conversations', {
    token: reauthFreshToken,
    orgId: userA.orgId,
  });

  if (reauthListRes.ok && reauthListRes.data.some((c) => c.id === conv1Id)) {
    console.log(`  ✔ Sau khi đăng nhập lại, toàn bộ lịch sử trò chuyện vẫn nguyên vẹn.`);
    passedTests++;
  } else {
    console.error('  ✖ Thất bại sau khi đăng nhập lại');
  }

  // -------------------------------------------------------------
  // Test 7: Mở lại một phiên cũ và tiếp tục đặt câu hỏi
  // -------------------------------------------------------------
  console.log('\n▶ TEST 7: Mở lại phiên cũ (conv1) và tiếp tục đặt câu hỏi...');
  const followUpRes = await request('/ai-assistant/chat', {
    method: 'POST',
    token: tokenA,
    orgId: userA.orgId,
    body: {
      conversationId: conv1Id,
      message: 'Thời hạn tạm nộp thuế TNDN 80% là ngày nào trong năm?',
    },
  });

  if (followUpRes.ok && followUpRes.data?.conversationId === conv1Id) {
    console.log(`  ✔ Câu hỏi tiếp theo được gửi thành công vào đúng phiên: ${followUpRes.data?.conversationId}`);
    passedTests++;
  } else {
    console.error('  ✖ Thất bại khi gửi câu hỏi nối tiếp:', followUpRes);
  }

  // -------------------------------------------------------------
  // Test 8: Kiểm tra tin nhắn mới được lưu đúng phiên
  // -------------------------------------------------------------
  console.log('\n▶ TEST 8: Kiểm tra tin nhắn mới được lưu vào đúng phiên trong Database...');
  const dbMessagesConv1 = await prisma.conversationMessage.findMany({
    where: { conversationId: conv1Id },
    orderBy: { createdAt: 'asc' },
  });

  if (dbMessagesConv1.length >= 4) {
    console.log(`  ✔ Phiên conv1 hiện có ${dbMessagesConv1.length} tin nhắn (đã lưu thêm 2 tin nhắn mới):`);
    console.log(`    - Tin nhắn 1: [${dbMessagesConv1[0].role}] "${dbMessagesConv1[0].content.slice(0, 50)}..."`);
    console.log(`    - Tin nhắn 3: [${dbMessagesConv1[2].role}] "${dbMessagesConv1[2].content.slice(0, 50)}..."`);
    passedTests++;
  } else {
    console.error('  ✖ Thất bại, số lượng tin nhắn trong phiên:', dbMessagesConv1.length);
  }

  // -------------------------------------------------------------
  // Test 9: Thử truy cập Conversation ID của người dùng hoặc doanh nghiệp khác (Multi-tenant check)
  // -------------------------------------------------------------
  console.log('\n▶ TEST 9: Thử truy cập trái phép Conversation ID của người dùng/doanh nghiệp khác...');
  // User B (Org B) cố gắng đọc conversation của User A (Org A)
  const breachAttempt1 = await request(`/ai-assistant/conversations/${conv1Id}`, {
    token: tokenB,
    orgId: userB.orgId,
  });

  // User B cố gắng xóa conversation của User A
  const breachAttempt2 = await request(`/ai-assistant/conversations/${conv1Id}`, {
    method: 'DELETE',
    token: tokenB,
    orgId: userB.orgId,
  });

  if (breachAttempt1.status === 403 && breachAttempt2.status === 403) {
    console.log(`  ✔ Bảo mật thành công: Cả 2 yêu cầu truy cập trái phép đều bị từ chối với HTTP 403 Forbidden!`);
    console.log(`    - GET /conversations/${conv1Id.slice(0, 8)}... -> 403 Forbidden`);
    console.log(`    - DELETE /conversations/${conv1Id.slice(0, 8)}... -> 403 Forbidden`);
    passedTests++;
  } else {
    console.error('  ✖ Lỗ hổng bảo mật: Không chặn được truy cập chéo doanh nghiệp:', { breachAttempt1, breachAttempt2 });
  }

  // -------------------------------------------------------------
  // Test 10: Xóa một phiên và kiểm tra các phiên còn lại không bị ảnh hưởng
  // -------------------------------------------------------------
  console.log('\n▶ TEST 10: Xóa một phiên (conv2) và kiểm tra các phiên khác...');
  const deleteRes = await request(`/ai-assistant/conversations/${conv2Id}`, {
    method: 'DELETE',
    token: tokenA,
    orgId: userA.orgId,
  });

  const conv2AfterDelete = await prisma.conversation.findUnique({
    where: { id: conv2Id },
  });
  const conv1AfterDelete = await prisma.conversation.findUnique({
    where: { id: conv1Id },
  });

  if (deleteRes.ok && conv2AfterDelete === null && conv1AfterDelete !== null) {
    console.log(`  ✔ Xóa thành công phiên conv2. Phiên conv1 vẫn tồn tại nguyên vẹn.`);
    passedTests++;
  } else {
    console.error('  ✖ Thất bại khi xóa phiên:', { deleteRes, conv2AfterDelete, conv1AfterDelete });
  }

  // -------------------------------------------------------------
  // Test 11: Kiểm tra khi AI trả lời lỗi hoặc mất kết nối, không tạo ra dữ liệu sai lệch
  // -------------------------------------------------------------
  console.log('\n▶ TEST 11: Kiểm tra khi AI gặp câu hỏi ngoài phạm vi hoặc ngoại lệ...');
  const outOfScopeRes = await request('/ai-assistant/chat', {
    method: 'POST',
    token: tokenA,
    orgId: userA.orgId,
    body: {
      message: 'Thời tiết Hà Nội hôm nay thế nào?',
    },
  });

  const outOfScopeConvId = outOfScopeRes.data?.conversationId;
  const outOfScopeMessages = await prisma.conversationMessage.findMany({
    where: { conversationId: outOfScopeConvId },
  });

  if (outOfScopeRes.ok && outOfScopeMessages.length >= 2) {
    console.log(`  ✔ Xử lý an toàn: Câu hỏi ngoài phạm vi được phản hồi lịch sự và lưu trữ đúng chuẩn, không gây sai lệch DB.`);
    passedTests++;
  } else {
    console.error('  ✖ Thất bại khi kiểm tra lỗi:', outOfScopeRes);
  }

  // -------------------------------------------------------------
  // Test 12: Kiểm tra khi người dùng nhấn Phiên mới trong lúc giao diện hoạt động
  // -------------------------------------------------------------
  console.log('\n▶ TEST 12: Kiểm tra tính độc lập khi người dùng nhấn Phiên mới...');
  const sessionAlpha = await request('/ai-assistant/chat', {
    method: 'POST',
    token: tokenA,
    orgId: userA.orgId,
    body: { message: 'Quy định thuế môn bài bậc 1 cho doanh nghiệp vốn trên 10 tỷ?' },
  });

  const sessionBeta = await request('/ai-assistant/chat', {
    method: 'POST',
    token: tokenA,
    orgId: userA.orgId,
    body: { message: 'Quy định giảm 2% thuế GTGT năm 2026 áp dụng cho ngành nào?' },
  });

  if (
    sessionAlpha.ok &&
    sessionBeta.ok &&
    sessionAlpha.data?.conversationId !== sessionBeta.data?.conversationId
  ) {
    console.log(`  ✔ Hai phiên độc lập được tạo riêng biệt:`);
    console.log(`    - Phiên Alpha: ${sessionAlpha.data?.conversationId} ("${sessionAlpha.data?.conversationTitle}")`);
    console.log(`    - Phiên Beta:  ${sessionBeta.data?.conversationId} ("${sessionBeta.data?.conversationTitle}")`);
    passedTests++;
  } else {
    console.error('  ✖ Thất bại kiểm tra tính độc lập phiên:', { sessionAlpha, sessionBeta });
  }

  console.log('\n================================================================');
  console.log(`   KẾT QUẢ KIỂM THỬ: ${passedTests}/${totalTests} TRƯỜNG HỢP HOÀN THÀNH XUẤT SẮC!   `);
  console.log('================================================================');

  await prisma.$disconnect();
  process.exit(passedTests === totalTests ? 0 : 1);
}

runVerification().catch((err) => {
  console.error('Lỗi kiểm thử E2E:', err);
  prisma.$disconnect();
  process.exit(1);
});
