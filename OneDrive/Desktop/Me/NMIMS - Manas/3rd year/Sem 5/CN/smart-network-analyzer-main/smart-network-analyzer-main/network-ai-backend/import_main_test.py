import traceback

try:
    import main
    print('imported main ok')
except Exception as e:
    traceback.print_exc()
    print('IMPORT_ERROR')
