import fs from "fs";
import path from "path";
import { execFileSync, execSync } from "child_process";

export function getPythonExecutable(): string {
  const candidates = [
    process.env.PYTHON_BIN,
    path.join(process.cwd(), ".venv", "Scripts", "python.exe"),
    path.join(process.cwd(), ".venv", "bin", "python"),
    process.platform === "win32" ? "python" : "python3",
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    if (candidate.includes(path.sep) || candidate.includes("/")) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } else {
      return candidate;
    }
  }
  return "python";
}

export function getPythonCommand(): string {
  const exe = getPythonExecutable();
  return exe.includes(" ") || exe.includes(path.sep) ? `"${exe}"` : exe;
}

export function execPythonFile(scriptPath: string, args: string[] = []): string {
  return execFileSync(getPythonExecutable(), [scriptPath, ...args], { encoding: "utf-8" });
}

export function execPythonCode(code: string): string {
  return execFileSync(getPythonExecutable(), ["-c", code], { encoding: "utf-8" });
}

export function assertPythonScriptExecutable(scriptPath: string): void {
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Script not found: ${scriptPath}`);
  }
  const firstLine = fs.readFileSync(scriptPath, "utf8").split(/\r?\n/)[0] || "";
  if (!firstLine.startsWith("#!") || !firstLine.toLowerCase().includes("python")) {
    throw new Error(`Expected Python shebang in ${scriptPath}, got: ${firstLine}`);
  }
  if (process.platform !== "win32") {
    const stat = fs.statSync(scriptPath);
    if ((stat.mode & 0o111) === 0) {
      throw new Error(`Script lacks execute bit on POSIX: ${scriptPath}`);
    }
  }
}

export { execSync };
