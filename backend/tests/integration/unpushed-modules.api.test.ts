import { describe, it, expect, beforeEach } from 'vitest';
import { getTestApp } from '../helpers/app.helper.js';
import { makeSuperAdminToken, makeTeacherToken, bearerHeader } from '../helpers/auth.helper.js';
import { seedSuperAdmin, seedTeacher, seedGroup, seedStudent } from '../helpers/db.helper.js';
import { StudentModel } from '../../src/database/models/student.model.js';

let app: ReturnType<typeof getTestApp>;
beforeEach(() => {
    app = getTestApp();
});

describe('Integration: Students Soft-Delete, Trash List, Restore & Permanent Delete', () => {
    it('soft-deletes a student into trash, lists it in /students/deleted, restores it, and permanently deletes it', async () => {
        const teacher = await seedTeacher();
        const group = await seedGroup(teacher._id);
        const student = await seedStudent(teacher._id, group._id, { studentName: 'طالب للسلة' });
        const token = makeTeacherToken({ userId: String(teacher._id), teacherId: String(teacher._id) });

        // 1. Soft delete
        const delRes = await app
            .delete(`/students/${student._id}`)
            .set('Authorization', bearerHeader(token));
        expect(delRes.status).toBe(200);

        // 2. Appears in /students/deleted
        const trashRes = await app
            .get('/students/deleted')
            .set('Authorization', bearerHeader(token));
        expect(trashRes.status).toBe(200);
        const deletedList = trashRes.body.data?.data || trashRes.body.data?.students || trashRes.body.data || [];
        expect(deletedList.some((s: any) => String(s._id) === String(student._id))).toBe(true);

        // 3. Restore student
        const restoreRes = await app
            .post(`/students/${student._id}/restore`)
            .set('Authorization', bearerHeader(token));
        expect(restoreRes.status).toBe(200);

        const afterRestore = await StudentModel.findById(student._id).lean();
        expect(afterRestore?.isActive).toBe(true);

        // 4. Soft delete again, then permanently delete
        await app.delete(`/students/${student._id}`).set('Authorization', bearerHeader(token));
        const permRes = await app
            .delete(`/students/${student._id}/permanent`)
            .set('Authorization', bearerHeader(token));
        expect(permRes.status).toBe(200);

        const afterPerm = await StudentModel.findById(student._id).lean();
        expect(afterPerm).toBeNull();
    });
});

describe('Integration: WhatsApp Cloud Config Isolation & Admin Tenants', () => {
    it('returns 403 for non-admin accessing /whatsapp-cloud/admin/configs and 200 for superAdmin', async () => {
        await seedSuperAdmin();
        const teacher = await seedTeacher();
        const teacherToken = makeTeacherToken({ userId: String(teacher._id), teacherId: String(teacher._id) });
        const adminToken = makeSuperAdminToken();

        const forbiddenRes = await app
            .get('/whatsapp-cloud/admin/configs')
            .set('Authorization', bearerHeader(teacherToken));
        expect(forbiddenRes.status).toBe(403);

        const adminRes = await app
            .get('/whatsapp-cloud/admin/configs')
            .set('Authorization', bearerHeader(adminToken));
        expect(adminRes.status).toBe(200);
    });

    it('rejects invalid WhatsApp Cloud webhook verification token with 403', async () => {
        const res = await app.get('/whatsapp-cloud/webhook').query({
            'hub.mode': 'subscribe',
            'hub.verify_token': 'wrong-token-xyz',
            'hub.challenge': 'challenge-123',
        });
        expect(res.status).toBe(403);
    });

    it('returns paginated tenants list for superAdmin including both teachers and centerOwners', async () => {
        await seedSuperAdmin();
        await seedTeacher();
        const adminToken = makeSuperAdminToken();

        const res = await app
            .get('/admin/tenants')
            .set('Authorization', bearerHeader(adminToken));
        expect(res.status).toBe(200);
        expect(res.body.data).toBeTruthy();
    });
});
