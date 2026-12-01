import { Priority, TaskStatus, UserRole } from '@prisma/client';
import { TaskService } from './task.service';
import { ContextEngineService } from '../context-engine/context-engine.service';
import { AdminDlplService } from '../admin/admin-dlpl.service';
import { APPROVED_LEGAL_UPDATES_CONFIG_KEY } from '../../common/constants/legal-docs.constant';

describe('Dashboard Summary & Admin-Approved Legal Updates', () => {
  describe('TaskService.getDashboardSummary', () => {
    const orgId = 'org-dash-1';
    const refDate = new Date('2026-12-01T10:00:00.000Z');
    let mockPrisma: any;
    let taskService: TaskService;

    beforeEach(() => {
      mockPrisma = {
        task: {
          findMany: jest.fn(),
        },
      };
      taskService = new TaskService(mockPrisma);
    });

    it('returns neutral empty state when organization has 0 active tasks', async () => {
      mockPrisma.task.findMany.mockResolvedValue([]);

      const summary = await taskService.getDashboardSummary(orgId, refDate);

      expect(summary.hasData).toBe(false);
      expect(summary.totalTasks).toBe(0);
      expect(summary.complianceScore).toBeNull();
      expect(summary.highPriorityTasksCount).toBe(0);
      expect(summary.priorityStatusLabel).toBe('Chưa có nghĩa vụ được theo dõi');
      expect(summary.highPriorityTasks).toEqual([]);
    });

    it('computes exact linear compliance score (1/10 = 10) and excludes cancelled tasks', async () => {
      const futureDue = new Date('2026-12-20T00:00:00.000Z');
      const tasks = [
        // 1 completed
        {
          id: 't-1',
          code: 'T-1',
          title: 'Hoàn thành 1',
          category: 'Thuế TNDN',
          legalBasis: 'NĐ 91/2022',
          priority: Priority.high,
          status: TaskStatus.completed,
          dueDate: futureDue,
          assigneeRole: UserRole.owner,
          assigneeName: 'Owner',
          calculationBasisJson: null,
        },
        // 9 open medium/low tasks
        ...Array.from({ length: 9 }, (_, i) => ({
          id: `t-${i + 2}`,
          code: `T-${i + 2}`,
          title: `Nhiệm vụ ${i + 2}`,
          category: 'Thuế TNDN',
          legalBasis: 'NĐ 91/2022',
          priority: Priority.medium,
          status: TaskStatus.in_progress,
          dueDate: futureDue,
          assigneeRole: UserRole.owner,
          assigneeName: 'Owner',
          calculationBasisJson: null,
        })),
        // 2 cancelled tasks (must NOT affect denominator)
        {
          id: 't-c1',
          code: 'T-C1',
          title: 'Đã hủy 1',
          category: 'Thuế TNDN',
          legalBasis: 'NĐ 91/2022',
          priority: Priority.urgent,
          status: TaskStatus.cancelled,
          dueDate: new Date('2026-11-01T00:00:00.000Z'),
          assigneeRole: UserRole.owner,
          assigneeName: 'Owner',
          calculationBasisJson: null,
        },
        {
          id: 't-c2',
          code: 'T-C2',
          title: 'Đã hủy 2',
          category: 'Thuế TNDN',
          legalBasis: 'NĐ 91/2022',
          priority: Priority.high,
          status: TaskStatus.cancelled,
          dueDate: futureDue,
          assigneeRole: UserRole.owner,
          assigneeName: 'Owner',
          calculationBasisJson: null,
        },
      ];
      mockPrisma.task.findMany.mockResolvedValue(tasks);

      const summary = await taskService.getDashboardSummary(orgId, refDate);

      expect(summary.hasData).toBe(true);
      expect(summary.totalTasks).toBe(10);
      expect(summary.cancelledTasks).toBe(2);
      expect(summary.completedTasks).toBe(1);
      expect(summary.complianceScore).toBe(10);
      // Completed high & cancelled urgent must NOT be counted as open high priority
      expect(summary.highPriorityTasksCount).toBe(0);
      expect(summary.priorityStatusLabel).toBe('Trạng thái an toàn');
    });

    it('escalates overdue medium task to high priority with danger tag and computes 4-bucket chart accurately', async () => {
      const overdueDue = new Date('2026-11-25T00:00:00.000Z');
      const futureDue = new Date('2026-12-15T00:00:00.000Z');

      mockPrisma.task.findMany.mockResolvedValue([
        {
          id: 't-med-overdue',
          code: 'T-MED-OVERDUE',
          title: 'Kê khai tạm nộp Quý 3',
          category: 'Thuế TNDN',
          legalBasis: 'NĐ 91/2022',
          priority: Priority.medium,
          status: TaskStatus.in_progress,
          dueDate: overdueDue,
          assigneeRole: UserRole.owner,
          assigneeName: 'Owner',
          calculationBasisJson: null,
        },
        {
          id: 't-urgent-open',
          code: 'T-URGENT-OPEN',
          title: 'Quyết toán năm TNDN',
          category: 'Thuế TNDN',
          legalBasis: 'TT 20/2026',
          priority: Priority.urgent,
          status: TaskStatus.need_info,
          dueDate: futureDue,
          assigneeRole: UserRole.owner,
          assigneeName: 'Owner',
          calculationBasisJson: null,
        },
        {
          id: 't-done',
          code: 'T-DONE',
          title: 'Nộp lệ phí môn bài',
          category: 'Thuế',
          legalBasis: 'NĐ 139/2016',
          priority: Priority.low,
          status: TaskStatus.completed,
          dueDate: overdueDue,
          assigneeRole: UserRole.owner,
          assigneeName: 'Owner',
          calculationBasisJson: null,
        },
        {
          id: 't-waiting',
          code: 'T-WAIT',
          title: 'Rà soát chứng từ chi phí',
          category: 'Thuế TNDN',
          legalBasis: 'NĐ 320/2025',
          priority: Priority.medium,
          status: TaskStatus.waiting_verification,
          dueDate: futureDue,
          assigneeRole: UserRole.staff,
          assigneeName: 'Kế toán',
          calculationBasisJson: null,
        },
      ]);

      const summary = await taskService.getDashboardSummary(orgId, refDate);

      expect(summary.totalTasks).toBe(4);
      expect(summary.completedTasks).toBe(1);
      expect(summary.complianceScore).toBe(25);
      expect(summary.overdueTasks).toBe(1);
      expect(summary.attentionRequiredTasks).toBe(1);
      expect(summary.inProgressTasks).toBe(1);

      // Sum of 4 chart buckets must equal totalTasks
      const chartSum = summary.statusDistribution.reduce((acc, item) => acc + item.count, 0);
      expect(chartSum).toBe(summary.totalTasks);

      // High priority tasks = 2 (overdue medium escalated + open urgent), overdue sorted first
      expect(summary.highPriorityTasksCount).toBe(2);
      expect(summary.escalatedOverdueCount).toBe(1);
      expect(summary.highPriorityTasks[0].id).toBe('t-med-overdue');
      expect(summary.highPriorityTasks[0].priority).toBe('high');
      expect(summary.highPriorityTasks[0].originalPriority).toBe('medium');
      expect(summary.highPriorityTasks[0].isOverdue).toBe(true);
      expect(summary.highPriorityTasks[0].isDanger).toBe(true);
      expect(summary.highPriorityTasks[0].isEscalatedOverdue).toBe(true);
      expect(summary.highPriorityTasks[0].dangerLabel).toContain('Nguy hiểm');
      expect(summary.highPriorityTasks[1].id).toBe('t-urgent-open');
    });
  });

  describe('Admin-Approved Legal Updates Broadcast Flow', () => {
    it('returns empty pendingUpdates when Admin has not approved any update, and shows only approved non-acked updates', async () => {
      const store = new Map<string, string>();
      const acks: Array<{ organizationId: string; sourceCode: string; sourceVersion: string; status: string }> = [];

      const mockPrisma: any = {
        systemConfig: {
          findUnique: jest.fn(async ({ where }: any) =>
            store.has(where.key) ? { key: where.key, value: store.get(where.key) } : null,
          ),
          upsert: jest.fn(async ({ where, create, update }: any) => {
            const val = store.has(where.key) ? update.value : create.value;
            store.set(where.key, val);
            return { key: where.key, value: val };
          }),
        },
        orgLegalUpdateAck: {
          findMany: jest.fn(async ({ where }: any) =>
            where?.organizationId ? acks.filter((a) => a.organizationId === where.organizationId) : acks,
          ),
        },
      };

      const contextService = new ContextEngineService(mockPrisma, {} as any);
      const adminDlplService = new AdminDlplService(mockPrisma, {} as any, {} as any, {} as any);

      // 1. Before Admin approves anything -> must be empty (no unapproved 2003 docs!)
      const before = await contextService.getPendingLegalUpdates('org-1');
      expect(before.pendingUpdates).toEqual([]);
      expect(before.totalPending).toBe(0);

      // 2. Admin approves a new legal document update
      const approvedRes = await adminDlplService.approveLegalUpdate(
        {
          sourceType: 'LEGAL_DOCUMENT',
          sourceCode: '20/2026/TT-BTC',
          title: 'Thông tư 20/2026/TT-BTC hướng dẫn Luật Thuế TNDN',
          issuedBy: 'Bộ Tài chính',
          effectiveDate: '12/03/2026',
          sourceVersion: 'v2026.1',
        },
        'Super Admin',
      );
      expect(approvedRes.success).toBe(true);
      expect(store.has(APPROVED_LEGAL_UPDATES_CONFIG_KEY)).toBe(true);

      // 3. Enterprise now receives the approved update
      const afterApprove = await contextService.getPendingLegalUpdates('org-1');
      expect(afterApprove.totalPending).toBe(1);
      expect(afterApprove.pendingUpdates[0].sourceCode).toBe('20/2026/TT-BTC');

      // 4. After org-1 acknowledges it -> org-1 sees 0, org-2 still sees 1
      acks.push({
        organizationId: 'org-1',
        sourceCode: '20/2026/TT-BTC',
        sourceVersion: 'v2026.1',
        status: 'CONFIRMED',
      });
      const afterAckOrg1 = await contextService.getPendingLegalUpdates('org-1');
      const afterAckOrg2 = await contextService.getPendingLegalUpdates('org-2');
      expect(afterAckOrg1.totalPending).toBe(0);
      expect(afterAckOrg2.totalPending).toBe(1);

      // 5. Admin revokes it -> org-2 also stops seeing it
      await adminDlplService.revokeApprovedLegalUpdate(approvedRes.item.id);
      const afterRevokeOrg2 = await contextService.getPendingLegalUpdates('org-2');
      expect(afterRevokeOrg2.totalPending).toBe(0);
    });
  });
});
