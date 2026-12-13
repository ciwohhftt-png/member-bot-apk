#include <jni.h>
#include <node.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <unistd.h>

extern "C" JNIEXPORT jint JNICALL
Java_id_bot_member_BotService_startNode(JNIEnv* env, jclass, jstring jscript, jstring jlog, jstring jhome) {
  const char* script = env->GetStringUTFChars(jscript, nullptr);
  const char* log = env->GetStringUTFChars(jlog, nullptr);
  const char* home = env->GetStringUTFChars(jhome, nullptr);
  setenv("HOME", home, 1);
  setenv("TMPDIR", home, 1);
  if (freopen(log, "w", stdout)) { dup2(fileno(stdout), STDERR_FILENO); setvbuf(stdout, nullptr, _IOLBF, 0); }
  // libuv butuh argv dalam satu blok memori
  size_t n = strlen(script) + 1;
  char* buf = (char*) calloc(5 + n, 1);
  memcpy(buf, "node", 5);
  memcpy(buf + 5, script, n);
  char* argv[] = { buf, buf + 5, nullptr };
  return node::Start(2, argv);
}
