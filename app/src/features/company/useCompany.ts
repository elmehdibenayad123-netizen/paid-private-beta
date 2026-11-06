import { useResource, useSession } from '../../lib/session.tsx';
import { isCompany, isService, type Company, type Service } from '../../lib/types.ts';

export type CompanyBundle = { company: Company; services: Service[]; role: 'owner' | 'member' };
const valid = (d: any) => isCompany(d?.company) && Array.isArray(d?.services) && d.services.every(isService);

/** The signed-in member's company, re-read from the server (navigation never grants access). */
export function useCompany() {
  const { user } = useSession();
  return useResource<CompanyBundle>(user?.companyId ? '/v1/company' : null, valid);
}
