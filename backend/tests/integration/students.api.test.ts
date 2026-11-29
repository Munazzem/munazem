/**
 * tests/integration/students.api.test.ts
 *
 * Integration tests for the Students module.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { getTestApp } from '../helpers/app.helper.js';
import { makeTeacherToken, makeAssistantToken, bearerHeader } from '../helpers/auth.helper.js';
import { seedTeacher, seedAssistant, seedGroup, seedStudent } from '../helpers/db.helper.js';
import { GradeLevel } from '../../src/common/enums/enum.service.js';
import { CardModel } from '../../src/database/models/card.model.js';
import { StudentModel } from '../../src/database/models/student.model.js';
import { CardsService } from '../../src/modules/cards/cards.service.js';

let app: ReturnType<typeof getTestApp>;
beforeEach(() => { app = getTestApp(); });

describe('Students API', () => {

    describe('POST /students', () => {
        it('يربط الكارت الذكي تلقائياً بالطالب ويصبح LINKED عند إدخال barcode للكارت', async () => {
            const teacher = await seedTeacher();
            const group = await seedGroup();

            const card = await CardModel.create({
                cardNumber: 'CRD-TEST101',
                cardToken: '550e8400-e29b-41d4-a716-446655440101',
                teacherId: teacher._id,
                status: 'NEW',
            });

            const res = await app
                .post('/students')
                .set('Authorization', bearerHeader(makeTeacherToken()))
                .send({
                    fullName: 'محمد علي كارت',
                    studentPhone: '01011112222',
                    parentPhone: '01033334444',
                    gradeLevel: GradeLevel.PREP_1,
                    groupId: group._id.toString(),
                    barcode: card.cardNumber,
                });

            expect(res.status).toBe(201);
            const studentId = res.body.data._id;

            // Verify CardModel is LINKED to this student
            const updatedCard = await CardModel.findById(card._id).lean();
            expect(updatedCard?.status).toBe('LINKED');
            expect(updatedCard?.studentId?.toString()).toBe(studentId);

            // Verify scanning the card resolves to the newly created student
            const resolveResult = await CardsService.resolveCard(card.cardToken, teacher._id.toString());
            expect(resolveResult.cardStatus).toBe('LINKED');
            expect(resolveResult.student?.studentName).toBe('محمد علي كارت');
        });

        it('يقوم بالربط التلقائي الذاتي (Self-healing) إذا كان الطالب منشأ مسبقاً بنفس الباركود', async () => {
            const teacher = await seedTeacher();
            const group = await seedGroup();
            const student = await seedStudent(group._id as any);

            // Student has barcode, card exists as NEW
            const card = await CardModel.create({
                cardNumber: student.barcode,
                cardToken: '550e8400-e29b-41d4-a716-446655440202',
                teacherId: teacher._id,
                status: 'NEW',
            });

            // Resolving the card via its QR token should detect the student and heal the card status
            const resolveResult = await CardsService.resolveCard(card.cardToken, teacher._id.toString());
            expect(resolveResult.cardStatus).toBe('LINKED');
            expect(resolveResult.student?.studentName).toBe(student.studentName);

            const healedCard = await CardModel.findById(card._id).lean();
            expect(healedCard?.status).toBe('LINKED');
            expect(healedCard?.studentId?.toString()).toBe(student._id.toString());
        });

        it('يُنشئ طالب جديد بنجاح', async () => {
            await seedTeacher();
            const group = await seedGroup();

            const res = await app
                .post('/students')
                .set('Authorization', bearerHeader(makeTeacherToken()))
                .send({
                    fullName: 'طالب تجريبي جديد',
                    studentPhone: '01012345678',
                    parentPhone: '01087654321',
                    gradeLevel: GradeLevel.PREP_1,
                    groupId: group._id.toString()
                });

            expect(res.status).toBe(201);
            expect(res.body.data.studentName).toBe('طالب تجريبي جديد');
            expect(res.body.data.groupId).toBe(group._id.toString());
        });

        it('Assistant يمكنه إضافة طالب للمدرس', async () => {
            await seedTeacher();
            await seedAssistant();
            const group = await seedGroup();

            const res = await app
                .post('/students')
                .set('Authorization', bearerHeader(makeAssistantToken()))
                .send({
                    fullName: 'طالب مضاف بواسطة المساعد',
                    studentPhone: '01112345678',
                    parentPhone: '01187654321',
                    gradeLevel: GradeLevel.PREP_1,
                    groupId: group._id.toString()
                });

            expect(res.status).toBe(201);
        });

        it('يرفض الإضافة بـ 400 إذا كانت البيانات ناقصة', async () => {
            await seedTeacher();
            const res = await app
                .post('/students')
                .set('Authorization', bearerHeader(makeTeacherToken()))
                .send({
                    fullName: 'قصير', // أقل من 5
                    studentPhone: '123'
                });

            expect(res.status).toBe(400);
        });

        it('يُنشئ طالب جديد بدون أرقام هواتف بنجاح ولا يُخزن مفاتيح فارغة في MongoDB', async () => {
            await seedTeacher();
            const group = await seedGroup();

            const res = await app
                .post('/students')
                .set('Authorization', bearerHeader(makeTeacherToken()))
                .send({
                    fullName: 'طالب بدون هاتف إطلاقاً',
                    gradeLevel: GradeLevel.PREP_1,
                    groupId: group._id.toString()
                });

            expect(res.status).toBe(201);
            expect(res.body.data.studentName).toBe('طالب بدون هاتف إطلاقاً');
            
            // Check in raw DB doc that phone fields were omitted completely
            const rawDoc = await StudentModel.findById(res.body.data._id).lean();
            expect(rawDoc?.studentPhone).toBeUndefined();
            expect(rawDoc?.parentPhone).toBeUndefined();
        });

        it('يُنشئ طالب جديد مع هاتف واحد فقط بنجاح', async () => {
            await seedTeacher();
            const group = await seedGroup();

            const res = await app
                .post('/students')
                .set('Authorization', bearerHeader(makeTeacherToken()))
                .send({
                    fullName: 'طالب برقم هاتف واحد',
                    studentPhone: '01012345678',
                    gradeLevel: GradeLevel.PREP_1,
                    groupId: group._id.toString()
                });

            expect(res.status).toBe(201);
            const rawDoc = await StudentModel.findById(res.body.data._id).lean();
            expect(rawDoc?.studentPhone).toBe('01012345678');
            expect(rawDoc?.parentPhone).toBeUndefined();
        });
    });

    describe('POST /students/bulk', () => {
        it('يُضيف قائمة طلاب دفعة واحدة بنجاح', async () => {
            await seedTeacher();
            const group = await seedGroup();

            const res = await app
                .post('/students/bulk')
                .set('Authorization', bearerHeader(makeTeacherToken()))
                .send({
                    students: [
                        {
                            fullName: 'الطالب الأول',
                            studentPhone: '01011111111',
                            parentPhone: '01022222222',
                            gradeLevel: GradeLevel.PREP_1,
                            groupId: group._id.toString()
                        },
                        {
                            fullName: 'الطالب الثاني',
                            studentPhone: '01033333333',
                            parentPhone: '01044444444',
                            gradeLevel: GradeLevel.PREP_1,
                            groupId: group._id.toString()
                        }
                    ]
                });

            expect(res.status).toBe(201);
            expect(res.body.data.successCount).toBe(2);
        });
    });

    describe('GET /students', () => {
        it('يجلب قائمة الطلاب مع التصفح (Pagination)', async () => {
            await seedTeacher();
            const group = await seedGroup();
            await seedStudent(group._id as any, { studentName: 'أحمد', parentName: 'محمود', studentCode: '1A' });
            await seedStudent(group._id as any, { studentName: 'محمد', parentName: 'سعيد', studentCode: '1B' });

            const res = await app
                .get('/students?page=1&limit=10')
                .set('Authorization', bearerHeader(makeTeacherToken()));

            expect(res.status).toBe(200);
            expect(res.body.data.data.length).toBe(2);
        });
    });

    describe('GET /students/:id', () => {
        it('يجلب بيانات الطالب المطلوب بنجاح', async () => {
            await seedTeacher();
            const group = await seedGroup();
            const student = await seedStudent(group._id as any);

            const res = await app
                .get(`/students/${student._id}`)
                .set('Authorization', bearerHeader(makeTeacherToken()));

            expect(res.status).toBe(200);
            expect(res.body.data._id).toBe(student._id.toString());
        });

        it('يرجع 404 إذا كان الطالب غير موجود', async () => {
            await seedTeacher();
            const res = await app
                .get(`/students/6a6cbd60e0becff1f643fbb1`)
                .set('Authorization', bearerHeader(makeTeacherToken()));

            expect(res.status).toBe(404);
        });
    });

    describe('PUT /students/:id', () => {
        it('يُحدّث بيانات الطالب بنجاح', async () => {
            await seedTeacher();
            const group = await seedGroup();
            const student = await seedStudent(group._id as any);

            const res = await app
                .put(`/students/${student._id}`)
                .set('Authorization', bearerHeader(makeTeacherToken()))
                .send({
                    fullName: 'الاسم الجديد للطالب',
                    studentPhone: '01555555555'
                });

            expect(res.status).toBe(200);
            expect(res.body.data.studentName).toBe('الاسم الجديد للطالب');
        });

        it('لا يمسح الأرقام القديمة إذا لم يتم إرسالها في التعديل', async () => {
            await seedTeacher();
            const group = await seedGroup();
            const student = await seedStudent(group._id as any, {
                studentPhone: '01012345678',
                parentPhone: '01112345678',
            });

            const res = await app
                .put(`/students/${student._id}`)
                .set('Authorization', bearerHeader(makeTeacherToken()))
                .send({
                    fullName: 'تعديل اسم فقط دون لمس الهاتف',
                });

            expect(res.status).toBe(200);
            const rawDoc = await StudentModel.findById(student._id).lean();
            expect(rawDoc?.studentPhone).toBe('01012345678');
            expect(rawDoc?.parentPhone).toBe('01112345678');
        });

        it('يحذف رقم الهاتف ($unset) عند إرسال null', async () => {
            await seedTeacher();
            const group = await seedGroup();
            const student = await seedStudent(group._id as any, {
                studentPhone: '01012345678',
                parentPhone: '01112345678',
            });

            const res = await app
                .put(`/students/${student._id}`)
                .set('Authorization', bearerHeader(makeTeacherToken()))
                .send({
                    studentPhone: null,
                });

            expect(res.status).toBe(200);
            const rawDoc = await StudentModel.findById(student._id).lean();
            expect(rawDoc?.studentPhone).toBeUndefined();
            expect(rawDoc?.parentPhone).toBe('01112345678');
        });
    });

    describe('DELETE /students/:id (Soft Delete) & Restore & Permanent Delete', () => {
        it('ينقل الطالب إلى سلة المحذوفات (Soft Delete) ويخفيه من القوائم العادية دون مسح بياناته', async () => {
            await seedTeacher();
            const group = await seedGroup();
            const student = await seedStudent(group._id as any);

            const res = await app
                .delete(`/students/${student._id}`)
                .set('Authorization', bearerHeader(makeTeacherToken()));

            expect(res.status).toBe(200);

            // Student should not appear in normal GET /students
            const listRes = await app
                .get('/students')
                .set('Authorization', bearerHeader(makeTeacherToken()));
            expect(listRes.status).toBe(200);
            expect(listRes.body.data.data.find((s: any) => s._id === String(student._id))).toBeUndefined();

            // Student should return 404 on GET /students/:id
            const getRes = await app
                .get(`/students/${student._id}`)
                .set('Authorization', bearerHeader(makeTeacherToken()));
            expect(getRes.status).toBe(404);

            // Student should appear in GET /students/deleted
            const deletedRes = await app
                .get('/students/deleted')
                .set('Authorization', bearerHeader(makeTeacherToken()));
            expect(deletedRes.status).toBe(200);
            expect(deletedRes.body.data.data).toHaveLength(1);
            expect(deletedRes.body.data.data[0]._id).toBe(String(student._id));
            expect(deletedRes.body.data.data[0].deletedAt).toBeTruthy();
        });

        it('يسترجع الطالب من سلة المحذوفات بنجاح عبر POST /students/:id/restore', async () => {
            await seedTeacher();
            const group = await seedGroup();
            const student = await seedStudent(group._id as any);

            await app
                .delete(`/students/${student._id}`)
                .set('Authorization', bearerHeader(makeTeacherToken()));

            const restoreRes = await app
                .post(`/students/${student._id}/restore`)
                .set('Authorization', bearerHeader(makeTeacherToken()));

            expect(restoreRes.status).toBe(200);
            expect(restoreRes.body.data._id).toBe(String(student._id));
            expect(restoreRes.body.data.isActive).toBe(true);
            expect(restoreRes.body.data.deletedAt).toBeNull();

            // Student is back in normal GET /students/:id
            const getRes = await app
                .get(`/students/${student._id}`)
                .set('Authorization', bearerHeader(makeTeacherToken()));
            expect(getRes.status).toBe(200);

            // Trash is now empty
            const deletedRes = await app
                .get('/students/deleted')
                .set('Authorization', bearerHeader(makeTeacherToken()));
            expect(deletedRes.body.data.data).toHaveLength(0);
        });

        it('يحذف الطالب نهائياً من سلة المحذوفات عبر DELETE /students/:id/permanent ويرفض الحذف النهائي لطالب نشط', async () => {
            await seedTeacher();
            const group = await seedGroup();
            const student = await seedStudent(group._id as any);

            // Permanent delete on an active (non-trashed) student should fail with 404
            const prematureRes = await app
                .delete(`/students/${student._id}/permanent`)
                .set('Authorization', bearerHeader(makeTeacherToken()));
            expect(prematureRes.status).toBe(404);

            // Soft delete first
            await app
                .delete(`/students/${student._id}`)
                .set('Authorization', bearerHeader(makeTeacherToken()));

            // Permanent delete succeeds
            const permRes = await app
                .delete(`/students/${student._id}/permanent`)
                .set('Authorization', bearerHeader(makeTeacherToken()));
            expect(permRes.status).toBe(200);

            // Trash is empty and document is gone from DB
            const rawDoc = await StudentModel.findOne({ _id: student._id }).setOptions({ includeDeleted: true }).lean();
            expect(rawDoc).toBeNull();
        });
    });

    describe('GET /students/group/:groupId/cards', () => {
        it('يُصدر بطاقات المجموعة بنجاح ويرجع HTML', async () => {
            await seedTeacher();
            const group = await seedGroup();
            await seedStudent(group._id as any);

            const res = await app
                .get(`/students/group/${group._id}/cards`)
                .set('Authorization', bearerHeader(makeTeacherToken()));

            expect(res.status).toBe(200);
            expect(res.headers['content-type']).toContain('text/html');
        });
    });

});
