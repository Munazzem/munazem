import mongoose from 'mongoose';
import { describe, it, expect, beforeEach } from 'vitest';
import { getTestApp } from '../helpers/app.helper.js';
import { seedTeacher, seedGroup, seedStudent } from '../helpers/db.helper.js';
import { makeSuperAdminToken, makeTeacherToken, bearerHeader } from '../helpers/auth.helper.js';
import { StudentAppDeviceModel } from '../../src/database/models/student-app-device.model.js';
import { GradeLevel } from '../../src/common/enums/enum.service.js';

let app: ReturnType<typeof getTestApp>;
beforeEach(() => {
  app = getTestApp();
});

describe('Student App Auth, Permissions & Mobile Version Check', () => {
  it('GET /app/version returns default mandatory update config and Super Admin can update it', async () => {
    const res1 = await app.get('/app/version');
    expect(res1.status).toBe(200);
    expect(res1.body.data.forceUpdate).toBe(true);
    expect(res1.body.data.minVersion).toBe('1.0.0');

    const adminToken = makeSuperAdminToken();
    const patchRes = await app
      .patch('/admin/platform-settings/mobile-app')
      .set('Authorization', bearerHeader(adminToken))
      .send({
        latestVersion: '1.1.0',
        minVersion: '1.1.0',
        forceUpdate: true,
        updateMessage: 'تحديث إجباري للميزات الجديدة',
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.minVersion).toBe('1.1.0');

    const res2 = await app.get('/app/version');
    expect(res2.status).toBe(200);
    expect(res2.body.data.minVersion).toBe('1.1.0');
  });

  it('Student can log in with barcode only, access overview/attendance/exams, and is strictly blocked (403) from financials', async () => {
    const teacher = await seedTeacher({ name: 'أحمد علي', subject: 'فيزياء' });
    const group = await seedGroup({ teacherId: teacher._id, name: 'مجموعة السبت', gradeLevel: GradeLevel.PREP_1 });
    const student = await seedStudent(group._id, {
      teacherId: teacher._id,
      studentName: 'محمد طارق',
      studentCode: 'STU-1001',
      barcode: 'BC-1001',
      parentPhone: '01012345678',
      studentPhone: '',
      gradeLevel: GradeLevel.PREP_1,
    });

    const loginRes = await app.post('/student/auth/login').send({
      barcode: 'BC-1001',
      deviceId: 'student_dev_1',
      platform: 'android',
    });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.role).toBe('student');
    expect(loginRes.body.data.token).toBeTruthy();
    const studentToken = loginRes.body.data.token as string;

    const homeRes = await app
      .get('/parent/home')
      .set('Authorization', `Bearer ${studentToken}`)
      .set('X-Device-Id', 'student_dev_1');
    expect(homeRes.status).toBe(200);
    expect(homeRes.body.data.totalOutstandingDebt).toBe(0);
    expect(homeRes.body.data.children.length).toBe(1);
    expect(homeRes.body.data.children[0].subjects.length).toBe(1);

    const attRes = await app
      .get(`/parent/students/${student._id}/attendance`)
      .set('Authorization', `Bearer ${studentToken}`)
      .set('X-Device-Id', 'student_dev_1');
    expect(attRes.status).toBe(200);

    const examRes = await app
      .get(`/parent/students/${student._id}/exams`)
      .set('Authorization', `Bearer ${studentToken}`)
      .set('X-Device-Id', 'student_dev_1');
    expect(examRes.status).toBe(200);

    const finRes = await app
      .get(`/parent/students/${student._id}/financial`)
      .set('Authorization', `Bearer ${studentToken}`)
      .set('X-Device-Id', 'student_dev_1');
    expect(finRes.status).toBe(403);
  });

  it('Student can add a second teacher card via POST /student/auth/add-card and switch between teachers', async () => {
    const teacher1 = await seedTeacher({ name: 'أ. فيزياء', phone: '01099990001', subject: 'فيزياء' });
    const teacher2 = await seedTeacher({
      _id: new mongoose.Types.ObjectId(),
      name: 'أ. كيمياء',
      phone: '01099990002',
      subject: 'كيمياء',
    });
    const g1 = await seedGroup({ teacherId: teacher1._id, name: 'مجموعة 1', gradeLevel: GradeLevel.PREP_1 });
    const g2 = await seedGroup({ teacherId: teacher2._id, name: 'مجموعة 2', gradeLevel: GradeLevel.PREP_1 });

    const s1 = await seedStudent(g1._id, {
      teacherId: teacher1._id,
      studentName: 'سارة محمود',
      barcode: 'BC-S1',
      parentPhone: '01111111111',
      studentPhone: '',
      gradeLevel: GradeLevel.PREP_1,
    });
    const s2 = await seedStudent(g2._id, {
      teacherId: teacher2._id,
      studentName: 'سارة محمود',
      barcode: 'BC-S2',
      parentPhone: '01111111111',
      studentPhone: '',
      gradeLevel: GradeLevel.PREP_1,
    });

    const loginRes = await app.post('/student/auth/login').send({
      barcode: 'BC-S1',
      deviceId: 'student_dev_multi',
      platform: 'android',
    });
    expect(loginRes.status).toBe(200);
    const token1 = loginRes.body.data.token as string;

    const addRes = await app
      .post('/student/auth/add-card')
      .set('Authorization', `Bearer ${token1}`)
      .set('X-Device-Id', 'student_dev_multi')
      .send({ barcode: 'BC-S2' });

    expect(addRes.status).toBe(200);
    expect(addRes.body.data.studentIds).toContain(s1._id.toString());
    expect(addRes.body.data.studentIds).toContain(s2._id.toString());

    const homeRes = await app
      .get('/parent/home')
      .set('Authorization', `Bearer ${addRes.body.data.token}`)
      .set('X-Device-Id', 'student_dev_multi');
    expect(homeRes.status).toBe(200);
    expect(homeRes.body.data.children[0].subjects.length).toBe(2);
  });

  it('Enforces max 2 active devices per student and keeps Parent login completely unaffected', async () => {
    const teacher = await seedTeacher({ name: 'أ. رياضة', phone: '01088880001', subject: 'رياضيات' });
    const group = await seedGroup({ teacherId: teacher._id, name: 'مجموعة 3', gradeLevel: GradeLevel.PREP_1 });
    await seedStudent(group._id, {
      teacherId: teacher._id,
      studentName: 'عمر حسن',
      barcode: 'BC-MAX',
      parentPhone: '01222223333',
      studentPhone: '01555556666',
      gradeLevel: GradeLevel.PREP_1,
    });

    await app.post('/student/auth/login').send({ barcode: 'BC-MAX', deviceId: 'dev_1' });
    await app.post('/student/auth/login').send({ barcode: 'BC-MAX', deviceId: 'dev_2' });
    await app.post('/student/auth/login').send({ barcode: 'BC-MAX', deviceId: 'dev_3' });

    const activeDevices = await StudentAppDeviceModel.find({ isActive: true }).lean();
    expect(activeDevices.length).toBe(2);
    expect(activeDevices.map((d) => d.deviceId)).not.toContain('dev_1');

    // Parent login by barcode still works untouched
    const parentRes = await app.post('/parent/auth/verify-barcode').send({
      barcode: 'BC-MAX',
      deviceId: 'parent_dev_1',
      platform: 'android',
    });
    expect(parentRes.status).toBe(200);
    expect(parentRes.body.data.token).toBeTruthy();
  });

  it('Student can submit an inquiry, teacher sees it ONLY in STUDENT inbox (not PARENT), replies, and student sees the reply', async () => {
    const teacher = await seedTeacher({ name: 'أ. خالد', phone: '01066660001', subject: 'إنجليزي' });
    const group = await seedGroup({ teacherId: teacher._id, name: 'مجموعة الاستفسار', gradeLevel: GradeLevel.PREP_1 });
    const student = await seedStudent(group._id, {
      teacherId: teacher._id,
      studentName: 'ياسين طارق',
      barcode: 'BC-INQ',
      parentPhone: '01055556666',
      studentPhone: '01511112222',
      gradeLevel: GradeLevel.PREP_1,
    });

    const loginRes = await app.post('/student/auth/login').send({
      barcode: 'BC-INQ',
      deviceId: 'stu_inq_dev',
    });
    const studentToken = loginRes.body.data.token as string;
    const teacherToken = makeTeacherToken({ userId: teacher._id.toString() });

    // 1. Student submits an inquiry
    const createRes = await app
      .post('/student/inquiries')
      .set('Authorization', `Bearer ${studentToken}`)
      .set('X-Device-Id', 'stu_inq_dev')
      .send({
        studentId: student._id.toString(),
        category: 'ACADEMIC_LEVEL',
        body: 'يا مستر السؤال الخامس في الواجب مش واضح',
        clientRequestId: 'stu-inq-req-1',
      });
    expect(createRes.status).toBe(201);
    const inquiryId = createRes.body.data._id as string;
    expect(createRes.body.data.senderRole).toBe('STUDENT');

    // 2. Teacher checks STUDENT inbox -> sees 1; PARENT inbox -> sees 0
    const studentInbox = await app
      .get('/inquiries?senderRole=STUDENT&state=open')
      .set('Authorization', bearerHeader(teacherToken));
    expect(studentInbox.status).toBe(200);
    expect(studentInbox.body.data.inquiries.length).toBe(1);

    const parentInbox = await app
      .get('/inquiries?senderRole=PARENT&state=open')
      .set('Authorization', bearerHeader(teacherToken));
    expect(parentInbox.status).toBe(200);
    expect(parentInbox.body.data.inquiries.length).toBe(0);

    // Counts are separated cleanly
    const countsRes = await app
      .get('/inquiries/counts')
      .set('Authorization', bearerHeader(teacherToken));
    expect(countsRes.status).toBe(200);
    expect(countsRes.body.data.studentOpen).toBe(1);
    expect(countsRes.body.data.parentOpen).toBe(0);

    // 3. Teacher replies to the student's inquiry
    const replyRes = await app
      .post(`/inquiries/${inquiryId}/reply`)
      .set('Authorization', bearerHeader(teacherToken))
      .send({
        body: 'راجع صفحة 14 وهشرحه تاني أول الحصة',
        clientRequestId: 'reply-stu-inq-1',
      });
    expect(replyRes.status).toBe(200);

    // 4. Student fetches their inquiries and sees the reply
    const studentListRes = await app
      .get(`/student/inquiries?studentId=${student._id}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .set('X-Device-Id', 'stu_inq_dev');
    expect(studentListRes.status).toBe(200);
    expect(studentListRes.body.data.inquiries.length).toBe(1);
    expect(studentListRes.body.data.inquiries[0].status).toBe('REPLIED');
    expect(studentListRes.body.data.inquiries[0].reply.body).toContain('صفحة 14');
  });
});
