# Copyright (c) 2022-2026, Harry Huang
# @ BSD 3-Clause License
import os
import os.path as osp
import sys
import time
from multiprocessing import freeze_support

from src import CollectModels as AU_Cm
from src import CollectVoice as AU_Cv
from src import CombineRGBwithA as AU_Cb
from src import DecodeTextAsset as AU_Fb
from src import ModelsDataDist as AU_Mdd
from src import ResolveAB as AU_Rs
from src import ResolveSpine as AU_Sp
from src import ResolveUSM as AU_Usm
from src import VoiceDataDist as AU_Vdd
from src.ui.RichCLI import MenuOption, RichCLI
from src.ui.UserInput import ParamInputSession, UserInput
from src.utils import ArgParser
from src.utils.Config import Config
from src.utils.GlobalMethods import rmdir, stacktrace, try_shorten_path
from src.utils.Logger import Logger

ARKUNPACKER_VERSION = "v5.3"
ARKUNPACKER_LOCAL = "zh-CN"
CLI = RichCLI.get_instance()


def prt_homepage():
    Logger.info("CI: In Homepage.")
    CLI.clear()
    os.chdir(".")
    CLI.show_menu(
        f"Welcome to ArkUnpacker {ARKUNPACKER_VERSION}",
        [
            MenuOption("1", "One-Click Run", "Unpack resources and merge RGB-Alpha images in current folder"),
            MenuOption("2", "Custom Resource Unpack", "Batch unpack .ab files and export selected asset types"),
            MenuOption("3", "Custom Image Merge", "Match RGB + Alpha images and export merged PNGs"),
            MenuOption("4", "Custom Text Decode", "Decode FlatBuffers / AES encrypted text data"),
            MenuOption("5", "Custom Spine Export", "Extract and export Spine model assets"),
            MenuOption("6", "Custom Criware USM Extract", "Extract and convert cutscene videos"),
            MenuOption("7", "ArkModels Tool", "Workflow for updating the Ark-Models repo"),
            MenuOption("8", "ArkVoice Tool", "Workflow for updating the Ark-Voice repo"),
            MenuOption("0", "Exit"),
        ],
    )


def prt_subtitle(msg: str):
    CLI.clear()
    os.chdir(".")
    CLI.show_section(msg)


def prt_continue():
    UserInput.press_enter_to_continue()


def warn_large_srcdir(srcdir: str, threshold: int = 10000):
    if not osp.isdir(srcdir):
        return
    count = 0
    for _, _, files in os.walk(srcdir):
        count += len(files)
        if count > threshold:
            CLI.show_notice(
                "High Load Warning",
                "The selected directory contains many files, which may take a long time and use significant memory/storage.\nConsider processing subdirectories in batches.",
            )
            if not UserInput.request_yes_or_no(
                "Continue with this task anyway?",
                default=False,
                note="Canceled by default",
            ):
                raise InterruptedError("User cancelled due to large directory")
            break


def warn_dir_intersection(srcdir: str, destdir: str):
    srcdir = os.path.abspath(srcdir)
    destdir = os.path.abspath(destdir)

    def is_subdir(parent, child):
        parent = os.path.join(parent, "")
        child = os.path.join(child, "")
        return os.path.commonprefix([parent, child]) == parent

    if srcdir == destdir or is_subdir(destdir, srcdir):
        CLI.show_notice(
            "Overlapping Directory Warning",
            "Source directory is inside or identical to the output directory. This may cause overwrites or duplicate scans.",
        )
        if not UserInput.request_yes_or_no(
            "Continue with this task anyway?",
            default=False,
            note="Canceled by default",
        ):
            raise InterruptedError("User cancelled due to directory intersection")


def warn_ffmpeg_not_available():
    with CLI.console.status("Checking FFmpeg availability..."):
        available = AU_Usm.is_ffmpeg_available()
    if available:
        return
    CLI.show_notice(
        "FFmpeg Unavailable",
        "FFmpeg appears unavailable.\nInstall it from https://ffmpeg.org/download.html and add its bin folder to PATH.",
        style="yellow",
    )
    if not UserInput.request_yes_or_no(
        "Continue with this task anyway?",
        default=False,
        note="Canceled by default",
    ):
        raise InterruptedError("User cancelled due to FFmpeg not available")


def run_quickaccess():
    Logger.info("CI: Run quick access.")
    CLI.title("ArkUnpacker - Processing")
    warn_large_srcdir(".")
    destdir = f"Unpacked_{int(time.time())}"
    ###
    prt_subtitle("Step 1 | Resource Unpack")
    time.sleep(1)
    AU_Rs.main(".", destdir)
    ###
    prt_subtitle("Step 2 | Image Merge")
    time.sleep(1)
    AU_Cb.main(destdir, f"Combined_{int(time.time())}")


def run_custom_resolve_ab():
    Logger.info("CI: Customized unpack mode.")
    session = ParamInputSession("Custom Resource Unpack")
    src = session.request_input_path(
        "Input Path",
        prompt="File or directory to unpack",
        note="Accepts a resource directory or single .ab file; relative paths supported",
    )
    warn_large_srcdir(src)
    destdir = session.request_output_path(
        "Output Dir",
        lambda: f"Unpacked_{int(time.time())}",
        prompt="Directory to save unpacked files",
    )
    warn_dir_intersection(src, destdir)
    do_del = False
    if osp.isdir(destdir):
        do_del = session.request_yes_or_no(
            "Clear Target Dir",
            default=False,
            prompt="Output directory already exists. Clear it first?",
            note="Keep existing contents by default",
        )
    session.set_bool("Clear Target Dir", do_del)
    separate = True
    if not osp.isfile(src):
        separate = session.request_yes_or_no(
            "Group by Source",
            default=True,
            prompt="Group exported results by source directory?",
            note="Grouped by default",
        )
    session.set_bool("Group by Source", separate)
    do_them = (
        session.request(
            "Asset types to export (multi-select, e.g. im or imj)",
            note="Options: i=Images, t=Text, a=Audio, m=Mesh (.obj), j=TypeTree JSON",
        )
        .lower()
        .strip()
    )
    do_img = "i" in do_them
    do_txt = "t" in do_them
    do_aud = "a" in do_them
    do_mesh = "m" in do_them
    do_tree = "j" in do_them
    session.set_bool("Images", do_img)
    session.set_bool("Text", do_txt)
    session.set_bool("Audio", do_aud)
    session.set_bool("Mesh", do_mesh)
    session.set_bool("Typetree JSON", do_tree)
    session.confirm_start()
    CLI.title("ArkUnpacker - Processing")
    AU_Rs.main(src, destdir, do_del, do_img, do_txt, do_aud, do_mesh, do_tree, separate)


def run_custom_combine_image():
    Logger.info("CI: Customized image combine mode.")
    session = ParamInputSession("Custom Image Merge")
    rootdir = session.request_input_path(
        "Input Dir",
        prompt="Directory containing source images",
        note="Must contain RGB/Alpha images to merge; relative paths supported",
    )
    destdir = session.request_output_path(
        "Output Dir",
        lambda: f"Combined_{int(time.time())}",
        prompt="Directory to save merged images",
    )
    warn_dir_intersection(rootdir, destdir)
    do_del = False
    if osp.isdir(destdir):
        do_del = session.request_yes_or_no(
            "Clear Target Dir",
            default=False,
            prompt="Output directory already exists. Clear it first?",
            note="Keep existing contents by default",
        )
    session.set_bool("Clear Target Dir", do_del)
    session.confirm_start()
    CLI.title("ArkUnpacker - Processing")
    AU_Cb.main(rootdir, destdir, do_del)


def run_custom_textasset_decode():
    Logger.info("CI: Customized textasset decoding mode.")
    session = ParamInputSession("Custom Text Decode")
    rootdir = session.request_input_path(
        "Input Dir",
        prompt="Directory containing files to decode",
        note="If unsure which files are TextAssets, select the whole unpacked folder",
    )
    destdir = session.request_output_path(
        "Output Dir",
        lambda: f"Decoded_{int(time.time())}",
        prompt="Directory to save decoded output",
    )
    warn_dir_intersection(rootdir, destdir)
    do_del = False
    if osp.isdir(destdir):
        do_del = session.request_yes_or_no(
            "Clear Target Dir",
            default=False,
            prompt="Output directory already exists. Clear it first?",
            note="Keep existing contents by default",
        )
    session.set_bool("Clear Target Dir", do_del)
    session.confirm_start()
    CLI.title("ArkUnpacker - Processing")
    AU_Fb.main(rootdir, destdir, do_del)


def run_custom_resolve_spine():
    Logger.info("CI: Customized Spine export mode.")
    session = ParamInputSession("Custom Spine Export")
    src = session.request_input_path(
        "Input Path",
        prompt="File or directory to unpack",
        note="Accepts a resource directory or single file; relative paths supported",
    )
    destdir = session.request_output_path(
        "Output Dir",
        lambda: f"Spine_{int(time.time())}",
        prompt="Directory to export Spine models",
    )
    warn_dir_intersection(src, destdir)
    do_del = False
    if osp.isdir(destdir):
        do_del = session.request_yes_or_no(
            "Clear Target Dir",
            default=False,
            prompt="Output directory already exists. Clear it first?",
            note="Keep existing contents by default",
        )
    session.set_bool("Clear Target Dir", do_del)
    separate = True
    if not osp.isfile(src):
        separate = session.request_yes_or_no(
            "Group by Source",
            default=True,
            prompt="Group exported results by source directory?",
            note="Grouped by default",
        )
    session.set_bool("Group by Source", separate)
    session.confirm_start()
    CLI.title("ArkUnpacker - Processing")
    AU_Sp.main(src, destdir, do_del, separate)


def run_custom_resolve_usm():
    Logger.info("CI: Customized Criware USM extraction mode.")
    session = ParamInputSession("Custom Criware USM Extract")
    warn_ffmpeg_not_available()
    src = session.request_input_path(
        "Input Path",
        prompt="Source USM file or directory",
        note="Accepts a directory or single USM file; relative paths supported",
    )
    warn_large_srcdir(src)
    destdir = session.request_output_path(
        "Output Dir",
        lambda: f"USM_Extracted_{int(time.time())}",
        prompt="Directory to save exported output",
    )
    warn_dir_intersection(src, destdir)
    do_del = False
    if osp.isdir(destdir):
        do_del = session.request_yes_or_no(
            "Clear Target Dir",
            default=False,
            prompt="Output directory already exists. Clear it first?",
            note="Keep existing contents by default",
        )
    session.set_bool("Clear Target Dir", do_del)
    CLI.clear()
    CLI.show_menu(
        session.title,
        [
            MenuOption("1", "Export Audio Only"),
            MenuOption("2", "Export Video Only"),
            MenuOption("3", "Merge Audio & Video", "(Recommended)"),
        ],
        intro=[f"{name}: {value}" for name, value in session.rows],
    )
    extract_mode = UserInput.request_options(["1", "2", "3"])
    if extract_mode == "1":
        do_vid, do_aud = False, True
    elif extract_mode == "2":
        do_vid, do_aud = True, False
    else:  # extract_mode == "3"
        do_vid, do_aud = True, True
    session.set_bool("Export Video", do_vid)
    session.set_bool("Export Audio", do_aud)
    session.confirm_start()
    CLI.title("ArkUnpacker - Processing")
    AU_Usm.main(src, destdir, do_del, do_vid, do_aud)


def run_arkmodels_unpacking(*, and_dirs=None, or_dirs=None, destdir):
    Logger.info("CI: ArkModels unpack mode.")
    prt_subtitle("ArkModels Extraction")
    ###
    assert (and_dirs is not None) ^ (or_dirs is not None)
    dirs = []
    if and_dirs is not None:
        for i in and_dirs:
            if not osp.exists(i):
                CLI.show_error("Missing Path", f"Folder {i} not found in working directory. Check resource location or version.")
                return
        dirs = and_dirs[:]
    if or_dirs is not None:
        found = False
        for i in or_dirs:
            if osp.exists(i):
                found = True
                dirs.append(i)
        if not found:
            CLI.show_error(
                "Missing Path",
                f"None of the following folders were found: {', '.join(or_dirs)}.\nCheck resource location or version.",
            )
            return
    CLI.title("ArkUnpacker - Processing")
    ###
    CLI.show_stage("Cleaning up...")
    rmdir(destdir)
    for i in dirs:
        if "refs/arts" == i:
            AU_Sp.main(i, destdir, do_del=False, separate=True, pfb_dir="battle")
        else:
            AU_Sp.main(i, destdir, do_del=False, separate=True, pfb_dir=None)


def run_arkmodels_anon_unpacking(dirs, destdir):
    Logger.info("CI: ArkModels unpack mode.")
    prt_subtitle("ArkModels Extraction")
    ###
    for i in dirs:
        if not osp.exists(i):
            CLI.show_error(
                "Missing Path",
                f"Folder {i} not found in working directory. Check folder location or version.",
            )
            return
    CLI.title("ArkUnpacker - Processing")
    ###
    CLI.show_stage("Cleaning up...")
    rmdir(destdir)
    for i in dirs:
        AU_Rs.main(
            i,
            destdir,
            do_del=False,
            do_img=False,
            do_txt=True,
            do_aud=False,
            separate=True,
        )


def run_arkmodels_filtering(dirs, destdirs):
    Logger.info("CI: ArkModels file filter mode.")
    prt_subtitle("ArkModels Sorting")
    ###
    dirs_ = []
    destdirs_ = []
    for i, j in zip(dirs, destdirs):
        if not osp.exists(i):
            CLI.show_error(
                "Missing Path",
                f'Folder {i} not found in working directory. Run "Model Extraction" first.',
            )
            try:
                UserInput.request("Press Enter to force continue")
            except InterruptedError:
                return
        else:
            dirs_.append(i)
            destdirs_.append(j)
    ###
    AU_Cm.main(dirs_, destdirs_)


def run_arkmodels_data_dist(mdd_temp_dir):
    Logger.info("CI: ArkModels dataset mode.")
    prt_subtitle("ArkModels Dataset Generation")
    ###
    for i in ["models", "models_enemies", "models_illust"]:
        if not osp.exists(i):
            CLI.show_error("Missing Path", f'Folder {i} not found in working directory. Run "Model Sorting" first.')
            try:
                UserInput.request("Press Enter to force continue")
            except InterruptedError:
                return
    if not osp.exists(mdd_temp_dir):
        CLI.show_error("Missing Path", f'Folder {mdd_temp_dir} not found. Run "Anonymous Data Extraction" first.')
        return
    AU_Mdd.main(mdd_temp_dir)


def run_arkmodels_workflow():
    def visual(fp: str):
        return RichCLI.format_path_state(fp, osp.exists(fp))

    Logger.info("CI: In ArkModels workflow.")

    def prt_arkmodels_menu():
        CLI.clear()
        os.chdir(".")
        cwd = osp.abspath(osp.normpath(os.getcwd()))
        cwd_shortened = try_shorten_path(cwd)
        intro = []
        if cwd != cwd_shortened:
            intro.append(f"Output dir: {cwd_shortened}")
        CLI.show_menu(
            "ArkModels Extraction & Sorting",
            [
                MenuOption("1", "One-Click Run", "Run all steps in order"),
                MenuOption("2", "Extract Operator Building Models", f"{visual('chararts')}；{visual('skinpack')}"),
                MenuOption("3", "Extract Enemy Battle Models", f"{visual('battle/prefabs/enemies')}；{visual('refs/arts')}"),
                MenuOption("4", "Extract Dynamic Art Models", visual("arts/dynchars")),
                MenuOption("5", "Extract Anonymous Data", visual(AU_Mdd.ModelsDist.GAMEDATA_DIR)),
                MenuOption("6", "Sort Models"),
                MenuOption("7", "Generate Dataset"),
                MenuOption("0", "Back"),
            ],
            intro=intro or None,
        )

    norm_tmp_dir = lambda x: try_shorten_path(osp.abspath(osp.normpath(x)))
    temp_dir_1 = norm_tmp_dir("temp/am_upk_operator")
    temp_dir_2 = norm_tmp_dir("temp/am_upk_enemy")
    temp_dir_3 = norm_tmp_dir("temp/am_upk_dynillust")
    temp_dir_4 = norm_tmp_dir("temp/am_upk_mdd")

    while True:
        CLI.title("ArkUnpacker")
        prt_arkmodels_menu()
        order = UserInput.request_options(["0", "1", "2", "3", "4", "5", "6", "7"])
        wildcard = False
        if order == "1":
            wildcard = True
        if order == "2" or wildcard:
            run_arkmodels_unpacking(
                and_dirs=["chararts", "skinpack"],
                destdir=temp_dir_1,
            )
        if order == "3" or wildcard:
            # battle/prefabs/enemies: enemy spine for game version <= v2.5.05
            # refs/arts: enemy spine for game version >= v2.5.60
            run_arkmodels_unpacking(
                or_dirs=["battle/prefabs/enemies", "refs/arts"],
                destdir=temp_dir_2,
            )
        if order == "4" or wildcard:
            run_arkmodels_unpacking(
                and_dirs=["arts/dynchars"],
                destdir=temp_dir_3,
            )
        if order == "5" or wildcard:
            run_arkmodels_anon_unpacking(
                [AU_Mdd.ModelsDist.GAMEDATA_DIR],
                temp_dir_4,
            )
        if order == "6" or wildcard:
            run_arkmodels_filtering(
                [temp_dir_1, temp_dir_2, temp_dir_3],
                ["models", "models_enemies", "models_illust"],
            )
        if order == "7" or wildcard:
            run_arkmodels_data_dist(temp_dir_4)
        if order in ["1", "2", "3", "4", "5", "6", "7"]:
            prt_continue()
        if order == "0":
            return


def run_arkvoice_unpacking(dir, destdir1, destdir2, wildcard=False):
    def visual(fp: str):
        return RichCLI.format_path_state(fp, osp.exists(fp))

    Logger.info("CI: ArkVoice unpack mode.")

    def prt_arkvoice_unpacking_menu(dir, destdir1):
        CLI.clear()
        os.chdir(".")
        CLI.show_menu(
            "ArkVoice Extraction & Sorting",
            [
                MenuOption("1", "Extract Wav Only", visual(dir)),
                MenuOption("2", "Convert Wav to Ogg Only", visual(destdir1)),
                MenuOption("3", "Extract & Convert"),
                MenuOption("0", "Cancel"),
            ],
        )

    while True:
        CLI.title("ArkUnpacker")
        prt_arkvoice_unpacking_menu(dir, destdir1)
        order = "0"
        if not wildcard:
            order = UserInput.request_options(["0", "1", "2", "3"])
        if order == "3":
            wildcard = True
        if order == "1" or wildcard:
            if not osp.exists(dir):
                CLI.show_error("Missing Path", f"Folder {dir} not found in working directory.")
                return
            CLI.show_stage("Cleaning up...")
            rmdir(destdir1)
            CLI.title("ArkUnpacker - Processing")
            AU_Rs.main(
                dir,
                destdir1,
                do_del=False,
                do_img=False,
                do_txt=False,
                do_aud=True,
                separate=True,
            )
        if order == "2" or wildcard:
            if not osp.exists(destdir1):
                CLI.show_error("Missing Path", f"Folder {destdir1} not found in working directory. Run previous step first.")
                return
            CLI.show_stage("Cleaning up...")
            rmdir(destdir2)
            CLI.title("ArkUnpacker - Processing")
            AU_Cv.main(destdir1, destdir2, "custom" in destdir2)
        if order == "0":
            return


def run_arkvoice_data_dist():
    Logger.info("CI: ArkVoice dataset mode.")
    prt_subtitle("ArkVoice Dataset Generation")
    ###
    AU_Vdd.main()


def run_arkvoice_workflow():
    Logger.info("CI: In ArkVoice workflow.")

    def prt_arkvoice_menu():
        CLI.clear()
        os.chdir(".")
        CLI.show_menu(
            "ArkVoice Extraction & Sorting",
            [
                MenuOption("1", "One-Click Run", "Run all steps in order"),
                MenuOption("2", "Extract & Sort JP Voice", "audio/sound_beta_2/voice"),
                MenuOption("3", "Extract & Sort CN Voice", "audio/sound_beta_2/voice_cn"),
                MenuOption("4", "Extract & Sort EN Voice", "audio/sound_beta_2/voice_en"),
                MenuOption("5", "Extract & Sort KR Voice", "audio/sound_beta_2/voice_kr"),
                MenuOption("6", "Extract & Sort Custom Voice", "audio/sound_beta_2/voice_custom"),
                MenuOption("7", "Generate Dataset"),
                MenuOption("0", "Back"),
            ],
        )

    while True:
        CLI.title("ArkUnpacker")
        prt_arkvoice_menu()
        order = UserInput.request_options(["0", "1", "2", "3", "4", "5", "6", "7"])
        wildcard = False
        if order == "1":
            wildcard = True
        if order == "2" or wildcard:
            run_arkvoice_unpacking("audio/sound_beta_2/voice", "temp/av_upk", "voice", wildcard)
        if order == "3" or wildcard:
            run_arkvoice_unpacking("audio/sound_beta_2/voice_cn", "temp/av_upk_cn", "voice_cn", wildcard)
        if order == "4" or wildcard:
            run_arkvoice_unpacking("audio/sound_beta_2/voice_en", "temp/av_upk_en", "voice_en", wildcard)
        if order == "5" or wildcard:
            run_arkvoice_unpacking("audio/sound_beta_2/voice_kr", "temp/av_upk_kr", "voice_kr", wildcard)
        if order == "6" or wildcard:
            run_arkvoice_unpacking(
                "audio/sound_beta_2/voice_custom",
                "temp/av_upk_custom",
                "voice_custom",
                wildcard,
            )
        if order == "7" or wildcard:
            run_arkvoice_data_dist()
        if order in ["1", "2", "3", "4", "5", "6", "7"]:
            prt_continue()
        if order == "0":
            return


if __name__ == "__main__":
    freeze_support()
    parser = ArgParser.INSTANCE
    try:
        Logger.set_instance(Config.get("log_file"), Config.get("log_level"))
        Logger.info("CI: Initialized")
        CLI.blank()
        args = parser.parse_args()
        parser.validate_logging_level_arg(args)
        Logger.set_level(args.logging_level)
        if getattr(args, "version", False):
            CLI.show_summary(
                "ArkUnpacker Version Info",
                [
                    ("Version", ARKUNPACKER_VERSION),
                    ("Language", ARKUNPACKER_LOCAL),
                ],
                border_style="cyan",
            )
            sys.exit(0)
        if getattr(args, "mode", None) is None:
            # No argument input -> ENTER -> Interactive CLI mode
            while True:
                try:
                    CLI.title("ArkUnpacker")
                    prt_homepage()
                    order = UserInput.request_options(["0", "1", "2", "3", "4", "5", "6", "7", "8"])
                    if order == "1":
                        run_quickaccess()
                        prt_continue()
                    elif order == "2":
                        run_custom_resolve_ab()
                        prt_continue()
                    elif order == "3":
                        run_custom_combine_image()
                        prt_continue()
                    elif order == "4":
                        run_custom_textasset_decode()
                        prt_continue()
                    elif order == "5":
                        run_custom_resolve_spine()
                        prt_continue()
                    elif order == "6":
                        run_custom_resolve_usm()
                        prt_continue()
                    elif order == "7":
                        run_arkmodels_workflow()
                    elif order == "8":
                        run_arkvoice_workflow()
                    elif order == "0":
                        break
                except InterruptedError as arg:
                    Logger.warn("CI: Program was slightly interrupted by user.")
                    CLI.show_notice("Soft Abort", str(arg), style="yellow")
        else:
            # Has arguments input -> GOTO -> The specified mode
            if args.mode == "ab":
                parser.validate_input_output_arg(args, allow_file_input=True)
                AU_Rs.main(
                    args.input,
                    args.output,
                    args.d,
                    args.image,
                    args.text,
                    args.audio,
                    args.mesh,
                    args.typetree,
                    args.group,
                )
            elif args.mode == "sp":
                parser.validate_input_output_arg(args, allow_file_input=True)
                AU_Sp.main(
                    args.input,
                    args.output,
                    args.d,
                    args.group,
                )
            elif args.mode == "cb":
                parser.validate_input_output_arg(args)
                AU_Cb.main(args.input, args.output, args.d)
            elif args.mode == "fb":
                parser.validate_input_output_arg(args)
                AU_Fb.main(args.input, args.output, args.d)
            elif args.mode == "cu":
                parser.validate_input_output_arg(args, allow_file_input=True)
                do_vid = not getattr(args, "no_video", False)
                do_aud = not getattr(args, "no_audio", False)
                AU_Usm.main(
                    args.input,
                    args.output,
                    args.d,
                    do_vid,
                    do_aud,
                )
    # Global error handlers
    except SystemExit as arg:
        Logger.info(f"CI: Program received explicit exit code {arg.code}")
        if arg.code not in (0, None):
            CLI.blank()
            CLI.show_error("Abnormal Exit", f"Process exited with code: {arg.code}")
        sys.exit(arg.code)
    except KeyboardInterrupt:
        Logger.error("CI: Program was forcibly interrupted by user.")
        CLI.blank()
        CLI.show_error("Aborted by User", "KeyboardInterrupt detected, exiting.")
        sys.exit(1)
    except ArgParser.ArgParserFailure as arg:
        Logger.error(f"CI: Program failed ti parse input arguments, {arg}")
        CLI.blank()
        CLI.show_error("CLI Argument Error", str(arg))
        CLI.show_dim(parser.format_usage().rstrip())
        sys.exit(2)
    except BaseException as arg:
        Logger.error(f"CI: Oops! Unexpected error occurred: {stacktrace()}")
        CLI.blank()
        CLI.show_error("Unhandled Exception", f"{type(arg).__name__}: {arg}")
        CLI.print_exception()
        UserInput.press_enter_to_exit()
        sys.exit(1)
    sys.exit(0)
