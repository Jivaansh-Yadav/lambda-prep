import { createFileRoute, Outlet } from '@tanstack/react-router';

export const Route = createFileRoute('/timetables')({
  component: TimetablesLayout,
});

function TimetablesLayout() {
  return <Outlet />;
}
