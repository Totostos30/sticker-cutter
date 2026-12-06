' Kroy - silent launch (no console window).
' The server stops itself after an hour without activity.
' For a visible log, run start.cmd instead.
Option Explicit
Dim sh, fso, here
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = here
sh.Run "cmd /c """ & here & "\start.cmd""", 0, False
