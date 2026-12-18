import geography from '../../shared/geography.json'

export type Role = 'admin'|'reviewer'|'quality'
export class ApiError extends Error {
  constructor(public status:number, message:string){super(message)}
}

export async function request<T>(path:string, role?:Role, body?:object): Promise<T> {
  const response=await fetch('/api/v1'+path, {
    method: body?'POST':'GET', cache:'no-store',
    headers: { ...(role?{'X-Demo-Role':role}:{}), ...(body?{'Content-Type':'application/json'}:{}) },
    body: body?JSON.stringify(body):undefined,
    signal: AbortSignal.timeout(8000)
  })
  if(!response.ok) {
    const detail=(await response.json().catch(()=>null))?.detail
    throw new ApiError(response.status,detail||'服务暂时不可用')
  }
  return response.json()
}

export const regions:Record<string,string>={CN:'中国',JP:'日本',US:'美国',FR:'法国',GB:'英国',DE:'德国',AU:'澳大利亚','150600':'鄂尔多斯市','150624':'鄂托克旗','150602':'东胜区','150100':'呼和浩特市'}
export const regionNames:Record<string,string>={
  ...geography.countries,...Object.fromEntries(Object.entries(geography.areas)
    .filter(([code])=>/^\d+$/.test(code)).map(([code,[name]])=>[code,name]))
}
export const saleAreas=Object.entries(geography.areas)
  .filter(([code,[,,level]])=>/^\d+$/.test(code)&&['city','district'].includes(level))
  .map(([code,[name]])=>({code,name}))
export const screenUrl='http://127.0.0.1:5174/'
