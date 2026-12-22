Set fso = CreateObject("Scripting.FileSystemObject")
rootDir = fso.GetParentFolderName(WScript.ScriptFullName)
pythonw = rootDir & "\backend\.venv\Scripts\pythonw.exe"
scriptPath = rootDir & "\backend\desktop_app.py"
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = rootDir & "\backend"
shell.Run """" & pythonw & """ """ & scriptPath & """", 0, False
