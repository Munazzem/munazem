import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { StudentService } from './students.service.js';
import { GroupCardsPdfService } from './group-cards-pdf.service.js';
import { SuccessResponse } from '../../common/utils/response/success.responce.js';
import { UnauthorizedException } from '../../common/utils/response/error.responce.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { authorizeRoles } from '../../middlewares/roles.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { createStudentSchema, updateStudentSchema, bulkCreateStudentsSchema, checkDuplicateStudentSchema } from '../../validation/student.validation.js';
import { UserRole } from '../../common/enums/enum.service.js';

class StudentController {
    
    // Helper to get the correct teacherId whether the user is a Teacher or an Assistant
    private static extractTeacherId(user: any): string {
        if (user.role === UserRole.teacher) return user.userId;
        if (user.role === UserRole.assistant && user.teacherId) return user.teacherId;
        throw UnauthorizedException({ message: 'طبيعة الحساب غير صالحة للقيام بهذه العملية' });
    }

    static async checkDuplicate(req: Request, res: Response, next: NextFunction) {
        try {
            const user = (req as any).user;
            const teacherId = StudentController.extractTeacherId(user);
            const result = await StudentService.checkDuplicateStudent(teacherId, req.body);
            return SuccessResponse({ res, data: result });
        } catch (error) {
            next(error);
        }
    }

    static async createStudent(req: Request, res: Response, next: NextFunction) {
        try {
            const user = (req as any).user;
            const teacherId = StudentController.extractTeacherId(user);
            const student = await StudentService.createStudent(teacherId, req.body);
            return SuccessResponse({ res, message: 'تم إضافة الطالب بنجاح', data: student, status: 201 });
        } catch (error) {
            next(error);
        }
    }

    static async getStudents(req: Request, res: Response, next: NextFunction) {
        try {
            const user = (req as any).user;
            const teacherId = StudentController.extractTeacherId(user);
            const students = await StudentService.getStudentsByTeacherId(teacherId, req.query);
            return SuccessResponse({ res, message: 'تم جلب الطلاب بنجاح', data: students });
        } catch (error) {
            next(error);
        }
    }

    static async getStudentById(req: Request, res: Response, next: NextFunction) {
        try {
            const user = (req as any).user;
            const teacherId = StudentController.extractTeacherId(user);
            const student = await StudentService.getStudentById(req.params.id as string, teacherId);
            return SuccessResponse({ res, message: 'تم جلب بيانات الطالب', data: student });
        } catch (error) {
            next(error);
        }
    }

    static async updateStudent(req: Request, res: Response, next: NextFunction) {
        try {
            const user = (req as any).user;
            const teacherId = StudentController.extractTeacherId(user);
            const updatedStudent = await StudentService.updateStudent(req.params.id as string, teacherId, req.body);
            return SuccessResponse({ res, message: 'تم تعديل بيانات الطالب بنجاح', data: updatedStudent });
        } catch (error) {
            next(error);
        }
    }

    static async deleteStudent(req: Request, res: Response, next: NextFunction) {
        try {
            const user = (req as any).user;
            const teacherId = StudentController.extractTeacherId(user);
            await StudentService.deleteStudent(req.params.id as string, teacherId, user.userId);
            return SuccessResponse({ res, message: 'تم نقل الطالب إلى سلة المحذوفات بنجاح' });
        } catch (error) {
            next(error);
        }
    }

    static async getDeletedStudents(req: Request, res: Response, next: NextFunction) {
        try {
            const user = (req as any).user;
            const teacherId = StudentController.extractTeacherId(user);
            const result = await StudentService.getDeletedStudents(teacherId, req.query);
            return SuccessResponse({ res, message: 'تم جلب الطلاب المحذوفين بنجاح', data: result });
        } catch (error) {
            next(error);
        }
    }

    static async restoreStudent(req: Request, res: Response, next: NextFunction) {
        try {
            const user = (req as any).user;
            const teacherId = StudentController.extractTeacherId(user);
            const restored = await StudentService.restoreStudent(req.params.id as string, teacherId, user.userId);
            return SuccessResponse({ res, message: 'تم استرجاع الطالب بنجاح', data: restored });
        } catch (error) {
            next(error);
        }
    }

    static async permanentDeleteStudent(req: Request, res: Response, next: NextFunction) {
        try {
            const user = (req as any).user;
            const teacherId = StudentController.extractTeacherId(user);
            await StudentService.permanentDeleteStudent(req.params.id as string, teacherId, user.userId);
            return SuccessResponse({ res, message: 'تم حذف الطالب نهائياً بنجاح' });
        } catch (error) {
            next(error);
        }
    }

    static async bulkCreateStudents(req: Request, res: Response, next: NextFunction) {
        try {
            const user = (req as any).user;
            const teacherId = StudentController.extractTeacherId(user);
            const result = await StudentService.bulkCreateStudents(teacherId, req.body.students);
            return SuccessResponse({ res, message: `تم إضافة ${result.successCount} من ${result.total} طالب`, data: result, status: 201 });
        } catch (error) {
            next(error);
        }
    }

    static async printGroupCards(req: Request, res: Response, next: NextFunction) {
        try {
            const user = (req as any).user;
            const teacherId = StudentController.extractTeacherId(user);
            const html = await GroupCardsPdfService.generateGroupCardsHtml(req.params.groupId as string, teacherId);
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.status(200).send(html);
        } catch (error) {
            next(error);
        }
    }
}

const router = Router();
router.use(authenticate);

// ============================================
// CRITICAL ROLE SEGREGATION: 
// Assistants have Write permissions (POST, PUT, DELETE)
// Teachers and Assistants have Read permissions (GET)
// ============================================

router.post('/check-duplicate', authorizeRoles(UserRole.assistant, UserRole.teacher), validate(checkDuplicateStudentSchema), StudentController.checkDuplicate);
router.post('/', authorizeRoles(UserRole.assistant, UserRole.teacher), validate(createStudentSchema), StudentController.createStudent);
router.post('/bulk', authorizeRoles(UserRole.assistant, UserRole.teacher), validate(bulkCreateStudentsSchema), StudentController.bulkCreateStudents);
router.post('/:id/restore', authorizeRoles(UserRole.assistant, UserRole.teacher), StudentController.restoreStudent);
router.put('/:id', authorizeRoles(UserRole.assistant, UserRole.teacher), validate(updateStudentSchema), StudentController.updateStudent);
router.delete('/:id/permanent', authorizeRoles(UserRole.assistant, UserRole.teacher), StudentController.permanentDeleteStudent);
router.delete('/:id', authorizeRoles(UserRole.assistant, UserRole.teacher), StudentController.deleteStudent);

router.get('/', authorizeRoles(UserRole.teacher, UserRole.assistant), StudentController.getStudents);
router.get('/deleted', authorizeRoles(UserRole.teacher, UserRole.assistant), StudentController.getDeletedStudents);
router.get('/group/:groupId/cards', authorizeRoles(UserRole.teacher, UserRole.assistant), StudentController.printGroupCards);
router.get('/:id', authorizeRoles(UserRole.teacher, UserRole.assistant), StudentController.getStudentById);

export default router;
