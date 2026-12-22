/* Native entry shim: choose no UI here. Run the shared launcher using bundled Node.
 * Runtime selection and application lifecycle belong to runtime.cjs. */
#ifdef _WIN32
#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#include <windows.h>
#include <shellapi.h>
#include <wchar.h>
#include <stdlib.h>
#include <stdio.h>
#define CAPACITY 32768
static wchar_t *quote(wchar_t *out, const wchar_t *arg) {
    *out++ = L'"';
    while (*arg) {
        unsigned slashes = 0;
        while (*arg == L'\\') { slashes++; arg++; }
        if (!*arg || *arg == L'"') slashes *= 2;
        while (slashes--) *out++ = L'\\';
        if (*arg == L'"') *out++ = L'\\';
        if (*arg) *out++ = *arg++;
    }
    *out++ = L'"'; *out++ = L' '; *out = 0; return out;
}
static BOOL WINAPI ignore_interrupt(DWORD event) { return event == CTRL_C_EVENT || event == CTRL_BREAK_EVENT; }
int WINAPI wWinMain(HINSTANCE instance, HINSTANCE previous, PWSTR command, int show) {
    (void)instance; (void)previous; (void)command; (void)show;
    wchar_t exe[CAPACITY], node[CAPACITY], script[CAPACITY], manifest[CAPACITY];
    DWORD length = GetModuleFileNameW(NULL, exe, CAPACITY);
    if (!length || length >= CAPACITY) return 1;
    wchar_t *slash = wcsrchr(exe, L'\\'); if (!slash) return 1; *slash = 0;
    if (wcslen(exe) + 70 >= CAPACITY) return 1;
    swprintf(node, CAPACITY, L"%ls\\resources\\runtime\\node.exe", exe);
    swprintf(script, CAPACITY, L"%ls\\resources\\launcher\\runtime.cjs", exe);
    swprintf(manifest, CAPACITY, L"%ls\\resources\\runtime.json", exe);
    int argc; wchar_t **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (!argv) return 1;
    size_t size = (wcslen(node) + wcslen(script) + wcslen(manifest)) * 2 + 32;
    for (int i = 1; i < argc; i++) size += wcslen(argv[i]) * 2 + 4;
    if (size >= CAPACITY) { LocalFree(argv); return 1; }
    wchar_t *line = calloc(size, sizeof(wchar_t)); if (!line) { LocalFree(argv); return 1; }
    wchar_t *end = quote(line, node); end = quote(end, script); end = quote(end, manifest);
    for (int i = 1; i < argc; i++) end = quote(end, argv[i]);
    BOOL attached = GetConsoleCP() != 0 || AttachConsole(ATTACH_PARENT_PROCESS);
    if (attached) SetConsoleCtrlHandler(ignore_interrupt, TRUE);
    STARTUPINFOW startup = {0}; startup.cb = sizeof(startup); PROCESS_INFORMATION child = {0};
    SetEnvironmentVariableW(L"NODE_OPTIONS", NULL); SetEnvironmentVariableW(L"NODE_PATH", NULL);
    HANDLE job = CreateJobObjectW(NULL, NULL);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = {0};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!job || !SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) { free(line); LocalFree(argv); return 1; }
    BOOL started = CreateProcessW(node, line, NULL, NULL, TRUE, CREATE_SUSPENDED | (attached ? 0 : CREATE_NO_WINDOW), NULL, NULL, &startup, &child);
    free(line); LocalFree(argv);
    if (!started) { fprintf(stderr, "GIDE: could not start bundled Node (error %lu).\n", GetLastError()); return 1; }
    if (!AssignProcessToJobObject(job, child.hProcess)) { TerminateProcess(child.hProcess, 1); CloseHandle(child.hThread); CloseHandle(child.hProcess); CloseHandle(job); return 1; }
    ResumeThread(child.hThread); CloseHandle(child.hThread); WaitForSingleObject(child.hProcess, INFINITE);
    DWORD code = 1; GetExitCodeProcess(child.hProcess, &code); CloseHandle(child.hProcess); CloseHandle(job);
    return (int)code;
}
#else
#include <unistd.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include <limits.h>
#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif
int main(int argc, char **argv) {
    char executable[PATH_MAX], node[PATH_MAX], script[PATH_MAX], manifest[PATH_MAX];
#ifdef __APPLE__
    uint32_t size = sizeof(executable);
    if (_NSGetExecutablePath(executable, &size)) return 1;
    const char *relative = "/../Resources";
#else
    ssize_t size = readlink("/proc/self/exe", executable, sizeof(executable) - 1);
    if (size < 0) { perror("GIDE: executable path"); return 1; } executable[size] = 0;
    const char *relative = "/resources";
#endif
    char *slash = strrchr(executable, '/'); if (!slash) return 1; *slash = 0;
    if (snprintf(node, sizeof(node), "%s%s/runtime/node", executable, relative) >= (int)sizeof(node) ||
        snprintf(script, sizeof(script), "%s%s/launcher/runtime.cjs", executable, relative) >= (int)sizeof(script) ||
        snprintf(manifest, sizeof(manifest), "%s%s/runtime.json", executable, relative) >= (int)sizeof(manifest)) return 1;
    char **arguments = calloc((size_t)argc + 3, sizeof(char *)); if (!arguments) return 1;
    arguments[0] = node; arguments[1] = script; arguments[2] = manifest;
    for (int i = 1; i < argc; i++) arguments[i + 2] = argv[i];
    unsetenv("NODE_OPTIONS"); unsetenv("NODE_PATH");
    execv(node, arguments); perror("GIDE: bundled Node"); free(arguments); return 1;
}
#endif
