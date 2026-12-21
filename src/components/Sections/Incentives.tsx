import IncentiveCard from '../IncentiveCard';
import { Perk } from '../../types';

interface IncentivesProps {
  perks: Perk[];
  onClaim: (amount: number, exp: number, perkId: string, data?: any) => void;
}

export default function Incentives({ perks, onClaim }: IncentivesProps) {
  const localPerks = perks.filter((p) => !p.isGlobal && p.meetsEligibility !== false);
  
  return (
    <div className="glass-card-purple rounded-2xl sm:rounded-[20px] p-3 sm:p-5 mb-5">
      <h2 className="font-extrabold uppercase tracking-widest text-[#eb008b] text-xl mb-3.5 sm:mb-5">Perks</h2>
      
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4">
        {localPerks.map((perk) => (
          <IncentiveCard 
            key={perk.id} 
            perk={perk} 
            onClaim={(amount, exp, perkId, data) => onClaim(amount, exp, perkId, data)} 
          />
        ))}
        {localPerks.length === 0 && (
          <div className="col-span-full py-10 text-center text-gray-500 uppercase text-sm font-bold">
            No active perks available right now. Check back soon!
          </div>
        )}
      </div>
    </div>
  );
}
