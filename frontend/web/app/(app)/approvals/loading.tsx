import { TableSkeleton } from '../table-kit';

export default function Loading() {
  return <TableSkeleton cols={5} rows={8} label="Loading approvals" />;
}
