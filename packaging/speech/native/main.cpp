#include "parakeet.h"
#include "json.hpp"
#include <iostream>
#include <vector>
#include <string>
#include <thread>
#include <algorithm>
#ifdef _WIN32
#define NOMINMAX
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#endif
using json = nlohmann::json;
int speech_main(int argc, char **argv) {
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
#endif
    if (argc != 2 && argc != 3) return 2;
    auto config = parakeet_context_default_params();
    if (argc == 3 && std::string(argv[2]) == "--cpu") config.use_gpu = false;
    auto *context = parakeet_init_from_file_with_params(argv[1], config);
    if (!context) { std::cout << json({{"error","Could not load the local Parakeet model."}}).dump() << std::endl; return 1; }
    std::cout << "{\"ready\":true}" << std::endl;
    unsigned char header[4];
    while (std::cin.read(reinterpret_cast<char *>(header), 4)) {
        uint32_t count = uint32_t(header[0]) | uint32_t(header[1]) << 8 | uint32_t(header[2]) << 16 | uint32_t(header[3]) << 24;
        if (!count || count > 16000 * 20) break;
        std::vector<float> audio(count);
        if (!std::cin.read(reinterpret_cast<char *>(audio.data()), count * sizeof(float))) break;
        auto params = parakeet_full_default_params(PARAKEET_SAMPLING_GREEDY);
        params.n_threads = std::min(4u, std::max(1u, std::thread::hardware_concurrency()));
        params.no_context = true;
        if (parakeet_full(context, params, audio.data(), int(count))) {
            std::cout << json({{"error","Local Parakeet recognition failed."}}).dump() << std::endl; continue;
        }
        auto words = json::array();
        for (int s = 0; s < parakeet_full_n_segments(context); ++s) {
            for (int i = 0; i < parakeet_full_n_tokens(context,s); ++i) {
                const char *raw = parakeet_full_get_token_text(context,s,i);
                if (!raw) continue;
                auto token = parakeet_full_get_token_data(context,s,i);
                std::string text(raw); size_t pos;
                while ((pos = text.find("▁")) != std::string::npos) text.erase(pos,3);
                if (text.empty()) continue;
                if (token.is_word_start || words.empty()) words.push_back({{"text",text},{"start",token.t0*10},{"end",token.t1*10},{"confidence",token.p}});
                else { auto &word = words.back(); word["text"] = word["text"].get<std::string>() + text; word["end"] = token.t1*10; word["confidence"] = std::min(word["confidence"].get<float>(),token.p); }
            }
        }
        std::string text;
        for (auto &word : words) { if (!text.empty()) text += " "; text += word["text"].get<std::string>(); }
        std::cout << json({{"text",text},{"words",words}}).dump() << std::endl;
    }
    parakeet_free(context); return 0;
}

#ifdef _WIN32
int wmain(int argc, wchar_t **wide) {
    std::vector<std::string> strings; std::vector<char *> args;
    for (int i=0;i<argc;i++) {
        const int size=WideCharToMultiByte(CP_UTF8,0,wide[i],-1,nullptr,0,nullptr,nullptr);
        std::string value(size,'\0');WideCharToMultiByte(CP_UTF8,0,wide[i],-1,&value[0],size,nullptr,nullptr);value.pop_back();strings.push_back(std::move(value));
    }
    for (auto &value : strings) args.push_back(value.data());
    return speech_main(argc,args.data());
}
#else
int main(int argc, char **argv) { return speech_main(argc,argv); }
#endif
