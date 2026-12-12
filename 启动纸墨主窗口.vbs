Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
cmd = "wscript.exe """ & root & "\LaunchFolio.vbs"""
shell.Run cmd, 0, False
