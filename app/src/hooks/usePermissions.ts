import { useAuthStore } from '../store/auth.store';

export const usePermissions = () => {
  const role = useAuthStore((s) => s.role);
  const isStudent = role === 'student';
  const isParent = role === 'parent';

  return {
    role,
    isStudent,
    isParent,
    canViewFinance: isParent,
    canSwitchChildren: isParent,
    canManageTeachers: isStudent,
  };
};
