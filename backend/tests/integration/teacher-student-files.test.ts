import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getTestApp } from '../helpers/app.helper.js';
import { seedTeacher, seedGroup, seedStudent } from '../helpers/db.helper.js';
import { makeTeacherToken, makeSuperAdminToken, bearerHeader } from '../helpers/auth.helper.js';
import { R2StorageService } from '../../src/infrastructure/storage/r2-storage.service.js';
import { GradeLevel } from '../../src/common/enums/enum.service.js';

let app: ReturnType<typeof getTestApp>;
beforeEach(() => {
  app = getTestApp();
  vi.restoreAllMocks();
});

describe('Teacher Student Messages & Files (R2 + Audience Separation + Super Admin Stats)', () => {
  it('Separates student messages/files from parent messages, serves older files to students, tracks reads, and updates Super Admin storage usage', async () => {
    const teacher = await seedTeacher({ name: 'أ. كريم', phone: '01077770001', subject: 'أحياء' });
    const groupA = await seedGroup({ teacherId: teacher._id, name: 'مجموعة أ', gradeLevel: GradeLevel.PREP_1 });
    const groupB = await seedGroup({ teacherId: teacher._id, name: 'مجموعة ب', gradeLevel: GradeLevel.PREP_1 });

    const studentA = await seedStudent(groupA._id, {
      teacherId: teacher._id,
      studentName: 'علي أحمد',
      barcode: 'BC-FA',
      parentPhone: '01033334444',
      studentPhone: '01500000001',
      gradeLevel: GradeLevel.PREP_1,
    });
    await seedStudent(groupB._id, {
      teacherId: teacher._id,
      studentName: 'يوسف خالد',
      barcode: 'BC-FB',
      parentPhone: '01033335555',
      studentPhone: '01500000002',
      gradeLevel: GradeLevel.PREP_1,
    });

    const teacherToken = makeTeacherToken({ userId: teacher._id.toString() });
    const adminToken = makeSuperAdminToken();

    // 0. By default, teacher is BLOCKED (403) from uploading files until Super Admin enables it
    const blockedPresign = await app
      .post('/teacher-messages/uploads/presign')
      .set('Authorization', bearerHeader(teacherToken))
      .send({
        kind: 'PDF',
        mime: 'application/pdf',
        sizeBytes: 1024,
        fileName: 'blocked.pdf',
      });
    expect(blockedPresign.status).toBe(403);

    // Super Admin enables studentFilesEnabled for this teacher
    const enableRes = await app
      .patch(`/admin/tenants/${teacher._id}/student-files-access`)
      .set('Authorization', bearerHeader(adminToken))
      .send({ enabled: true });
    expect(enableRes.status).toBe(200);
    expect(enableRes.body.data.studentFilesEnabled).toBe(true);

    vi.spyOn(R2StorageService, 'verifyUploadedObject').mockResolvedValue({
      exists: true,
      contentLength: 1024 * 1024, // 1 MB
      contentType: 'application/pdf',
    });
    vi.spyOn(R2StorageService, 'createSignedDownloadUrl').mockResolvedValue(
      'https://r2.example.com/signed-file.pdf'
    );
    const deleteSpy = vi.spyOn(R2StorageService, 'deleteObjects').mockResolvedValue();

    // 1. Teacher sends a PDF file to Group A students
    const pdfKey = `teachers/${teacher._id}/messages/2026-11/sample.pdf`;
    const createFileRes = await app
      .post('/teacher-messages')
      .set('Authorization', bearerHeader(teacherToken))
      .send({
        audience: 'STUDENTS',
        targetType: 'GROUP',
        groupId: groupA._id.toString(),
        title: 'ملزمة الفصل الأول',
        body: 'راجعوا الأسئلة قبل الحصة',
        attachments: [
          {
            kind: 'PDF',
            key: pdfKey,
            mime: 'application/pdf',
            sizeBytes: 1024 * 1024,
            fileName: 'chapter1.pdf',
          },
        ],
        clientRequestId: 'req-file-1',
      });
    expect(createFileRes.status).toBe(201);
    const fileMsgId = createFileRes.body.data._id as string;

    // 2. Teacher sends a text-only message to ALL students
    const createTextRes = await app
      .post('/teacher-messages')
      .set('Authorization', bearerHeader(teacherToken))
      .send({
        audience: 'STUDENTS',
        targetType: 'ALL',
        body: 'الحصة القادمة مراجعة شاملة',
        clientRequestId: 'req-text-1',
      });
    expect(createTextRes.status).toBe(201);

    // 3. Student A logs in AFTER messages were sent -> still sees older files & text separated
    const loginA = await app.post('/student/auth/login').send({
      barcode: 'BC-FA',
      deviceId: 'stu_dev_a',
    });
    expect(loginA.status).toBe(200);
    const tokenA = loginA.body.data.token as string;

    const filesFeed = await app
      .get(`/student/messages?type=FILES&studentId=${studentA._id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Device-Id', 'stu_dev_a');
    expect(filesFeed.status).toBe(200);
    expect(filesFeed.body.data.messages.length).toBe(1);
    expect(filesFeed.body.data.messages[0].attachments[0].url).toContain('signed-file.pdf');

    const textFeed = await app
      .get(`/student/messages?type=TEXT&studentId=${studentA._id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Device-Id', 'stu_dev_a');
    expect(textFeed.status).toBe(200);
    expect(textFeed.body.data.messages.length).toBe(1);
    expect(textFeed.body.data.messages[0].body).toContain('مراجعة شاملة');

    // 4. Student B (in Group B) does NOT see Group A's PDF
    const loginB = await app.post('/student/auth/login').send({
      barcode: 'BC-FB',
      deviceId: 'stu_dev_b',
    });
    const tokenB = loginB.body.data.token as string;
    const filesFeedB = await app
      .get('/student/messages?type=FILES')
      .set('Authorization', `Bearer ${tokenB}`)
      .set('X-Device-Id', 'stu_dev_b');
    expect(filesFeedB.status).toBe(200);
    expect(filesFeedB.body.data.messages.length).toBe(0);

    // 5. Mark read & check teacher history readCount
    await app
      .post(`/student/messages/${fileMsgId}/read`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Device-Id', 'stu_dev_a');

    const historyRes = await app
      .get('/teacher-messages?audience=STUDENTS')
      .set('Authorization', bearerHeader(teacherToken));
    expect(historyRes.status).toBe(200);
    const foundFileMsg = historyRes.body.data.messages.find((m: any) => m._id === fileMsgId);
    expect(foundFileMsg.readCount).toBe(1);

    // Parent audience filter returns 0 (completely isolated!)
    const parentHistory = await app
      .get('/teacher-messages?audience=PARENTS')
      .set('Authorization', bearerHeader(teacherToken));
    expect(parentHistory.status).toBe(200);
    expect(parentHistory.body.data.messages.length).toBe(0);

    // 6. Super Admin checks R2 storage usage
    const storageRes = await app
      .get('/admin/storage-usage')
      .set('Authorization', bearerHeader(adminToken));
    expect(storageRes.status).toBe(200);
    expect(storageRes.body.data.summary.totalBytes).toBe(1024 * 1024);
    expect(storageRes.body.data.summary.totalPdfs).toBe(1);

    // 7. Teacher deletes message -> R2 delete called & storage decremented to 0
    const delRes = await app
      .delete(`/teacher-messages/${fileMsgId}`)
      .set('Authorization', bearerHeader(teacherToken));
    expect(delRes.status).toBe(200);
    expect(deleteSpy).toHaveBeenCalledWith([pdfKey]);

    const storageAfter = await app
      .get('/admin/storage-usage')
      .set('Authorization', bearerHeader(adminToken));
    expect(storageAfter.body.data.summary.totalBytes).toBe(0);
  });
});
