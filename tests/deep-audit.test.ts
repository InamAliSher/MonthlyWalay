import { describe, expect, it } from "vitest";
import { computeBill, scheduleEditedWala } from "../src/domain/bill";
import { emptyState } from "../src/domain/seed";
import { milao } from "../src/domain/milao";
import { pinRecordState } from "../src/domain/pin";
import { operatorCsv } from "../src/domain/operator";
import { billText } from "../src/domain/share";
import type { AppState, Wala } from "../src/domain/types";
const wala=(patch:Partial<Wala>={}):Wala=>({id:"w1",preset:"doodh",name:"Doodh wala",rateType:"perUnit",unitLabel:"litre",rateHistory:[{from:"2026-11-01",ratePaisa:22000}],defaultQtyMilli:2000,qtyStepMilli:500,schedule:[0,1,2,3,4,5,6],scheduleHistory:[],startDate:"2026-11-01",sentMonths:[],sortOrder:1,...patch});
const state=(patch:Partial<AppState>={}):AppState=>({...emptyState(),onboarded:true,walay:[wala()],entries:[],money:[],...patch});
describe("20 Dec deep fixes",()=>{
 it("schedule edit to no-days refused, no retro-charge encoding",()=>{
   const w=wala({rateType:"fixed",schedule:[1,2,3,4,5,6]});
   expect(scheduleEditedWala(w,[],"2026-12-15")).toBe(w);
 });
 it("pin corrupt fails closed, absent/valid distinct",()=>{
   expect(pinRecordState(null)).toBe("absent");
   expect(pinRecordState("{")).toBe("corrupt");
   expect(pinRecordState(JSON.stringify({version:1,salt:"AA==",hash:"AA==",recoverySalt:"AA==",recoveryHash:"AA==",iterations:120000,createdAt:"2026-12-20"}))).toBe("corrupt");
 });
 it("milao never old+new rate exact",()=>{
   const s=state({walay:[wala({rateHistory:[{from:"2026-11-01",ratePaisa:5000},{from:"2026-12-15",ratePaisa:15000}],defaultQtyMilli:1000})],entries:[
     {walaId:"w1",date:"2026-12-01",status:"aaya",qtyMilli:1000,ratePaisa:5000},
     {walaId:"w1",date:"2026-12-02",status:"aaya",qtyMilli:1000,ratePaisa:5000},
     {walaId:"w1",date:"2026-12-16",status:"aaya",qtyMilli:2000,ratePaisa:15000}]});
   const bill=computeBill(s,"w1","2026-12","2026-12-31")!;
   const r=milao(s,"w1","2026-12","2026-12-31",bill.baqiPaisa+20000)!;
   expect(r.parts.some(p=>p.kind==="oldRate")&&r.parts.some(p=>p.kind==="newRate")).toBe(false);
 });
 it("operator CSV archived baqi + negative numeric",()=>{
   const s=state({walay:[wala({archivedAt:"2026-12-20",openingBaqiPaisa:-700000})]});
   const csv=operatorCsv(s,"2026-12","2026-12-31");
   expect(csv).toContain("archived");
   expect(csv).toContain("-7000.00");
   expect(csv).not.toContain("'-7000");
 });
 it("bill text carries bill number and paid stamp",()=>{
   const s=state({entries:[{walaId:"w1",date:"2026-12-01",status:"aaya",qtyMilli:2000,ratePaisa:22000}],money:[{id:"m1",walaId:"w1",date:"2026-12-02",appliesToMonth:"2026-12",kind:"payment",amountPaisa:44000}]});
   const bill=computeBill(s,"w1","2026-12","2026-12-31")!;
   const txt=billText(s.walay[0]!,bill,"roman",false,"2026-12-31",s.money);
   expect(txt).toContain("MW-202612-W1");
   expect(txt).toContain("Ada ho gaya");
 });
});
