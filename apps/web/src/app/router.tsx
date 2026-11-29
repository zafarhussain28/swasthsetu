import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { RequireRole } from '../core/auth/RequireRole';
import { LoadingState } from '../core/ui';

const LoginPage = lazy(() => import('../modules/auth/LoginPage'));
const WorkerHome = lazy(() => import('../modules/worker/WorkerHome'));
const DoctorHome = lazy(() => import('../modules/doctor/DoctorHome'));
const PatientHome = lazy(() => import('../modules/patient/PatientHome'));
const AdminHome = lazy(() => import('../modules/admin/AdminHome'));

export function AppRouter() {
  return (
    <Suspense fallback={<LoadingState />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route
          path="/worker/*"
          element={
            <RequireRole allowed={['worker']}>
              <WorkerHome />
            </RequireRole>
          }
        />
        <Route
          path="/doctor/*"
          element={
            <RequireRole allowed={['doctor']}>
              <DoctorHome />
            </RequireRole>
          }
        />
        <Route
          path="/patient/*"
          element={
            <RequireRole allowed={['patient']}>
              <PatientHome />
            </RequireRole>
          }
        />
        <Route
          path="/admin/*"
          element={
            <RequireRole allowed={['admin']}>
              <AdminHome />
            </RequireRole>
          }
        />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    </Suspense>
  );
}
