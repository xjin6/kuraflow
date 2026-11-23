import assert from 'node:assert/strict';
import {access,lstat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {execFile} from 'node:child_process';
import path from 'node:path';
import {promisify} from 'node:util';

const run=promisify(execFile);
const windows=process.platform==='win32';
// Node's Windows stat.mode describes DOS writability, not the NTFS DACL.
// Inspect the actual ACL without changing it or using localized account names.
const readACL=`$ErrorActionPreference='Stop'
Import-Module ($PSHOME+'\\Modules\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1')
Import-Module ($PSHOME+'\\Modules\\Microsoft.PowerShell.Utility\\Microsoft.PowerShell.Utility.psd1')
$acl=Get-Acl -LiteralPath $env:KURAFLOW_TEST_ACL_PATH
[pscustomobject]@{
  owner=$acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value
  currentUser=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  rules=@($acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]) | ForEach-Object {
    [pscustomobject]@{sid=$_.IdentityReference.Value;rights=[int]$_.FileSystemRights;type=[string]$_.AccessControlType}
  })
} | ConvertTo-Json -Depth 4 -Compress`;

export async function assertPrivatePathPermissions(t,target,mode){
  assert.ok([0o600,0o700].includes(mode));
  const info=await lstat(target);
  assert.equal(info.isSymbolicLink(),false,'private storage must be a real fixture path');
  assert.equal(mode===0o700?info.isDirectory():info.isFile(),true);
  await access(target,constants.R_OK|constants.W_OK);
  await t.test(`POSIX owner-only mode ${mode.toString(8)}`,{
    skip:windows?'Windows permissions use NTFS ACLs; checked separately below.':false,
  },async()=>assert.equal((await lstat(target)).mode&0o777,mode));
  if(!windows)return;
  await t.test('Windows ACL ownership and broad-principal access',async()=>{
    const executable=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    const {stdout}=await run(executable,['-NoLogo','-NoProfile','-NonInteractive','-Command',readACL],{
      env:{...process.env,KURAFLOW_TEST_ACL_PATH:path.resolve(target)},windowsHide:true,timeout:15000,maxBuffer:1024*1024,
    });
    const acl=JSON.parse(stdout.replace(/^\uFEFF/,''));
    assert.ok([acl.currentUser,'S-1-5-18','S-1-5-32-544'].includes(acl.owner),'private fixture owner must be this account, SYSTEM, or Administrators');
    assert.ok(Array.isArray(acl.rules)&&acl.rules.length>0,'an inspectable DACL is required');
    const broadPrincipals=new Set(['S-1-1-0','S-1-5-11','S-1-5-32-545']);
    // Read/list contents, write/append contents, delete, change ACL, take owner.
    const sensitiveRights=0x1|0x2|0x4|0x10000|0x40000|0x80000;
    const broadAccess=acl.rules.filter(rule=>rule.type==='Allow'&&broadPrincipals.has(rule.sid)&&(rule.rights&sensitiveRights)!==0);
    assert.deepEqual(broadAccess,[],'Everyone, Authenticated Users, and Users must not receive private-content access');
  });
}
